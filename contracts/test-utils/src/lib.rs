//! SafeOrbit test harness.
//!
//! Builds a complete SafeOrbit wallet inside the Soroban test host:
//!
//! * a real `SafeOrbitAccount` (OpenZeppelin `do_check_auth`),
//! * an Ed25519 verifier contract (OZ `verifiers::ed25519`),
//! * OZ `spending_limit` and `simple_threshold` wrapped as policy contracts,
//! * the four SafeOrbit policies,
//! * a Stellar Asset Contract standing in for USDC.
//!
//! Transfers are authorized with **real Ed25519 signatures** over real Soroban
//! authorization entries (`Env::set_auths`), so every policy runs exactly as it
//! would on-chain. `check_auth` gives direct access to `__check_auth` when a
//! test needs the exact contract error code.
#![allow(clippy::too_many_arguments)]
extern crate std;

use core::cell::Cell;

use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs,
        Limits, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, Error, IntoVal, InvokeError, Map, String, Symbol, TryFromVal, Val,
    Vec,
};
use stellar_accounts::{
    policies::{simple_threshold, spending_limit, Policy},
    smart_account::{AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, Signer},
    verifiers::{ed25519, Verifier},
};

pub use safeorbit_account::{RuleInit, SafeOrbitAccount, SafeOrbitAccountClient};
pub use safeorbit_emergency_freeze::{
    EmergencyFreezePolicy, EmergencyFreezePolicyClient, FreezeParams,
};
pub use safeorbit_function_guard::FunctionGuardPolicy;
pub use safeorbit_new_payee_timelock::{
    NewPayeeTimelockPolicy, NewPayeeTimelockPolicyClient, TimelockParams,
};
pub use safeorbit_payee_allowlist::{
    AllowlistParams, PayeeAllowlistPolicy, PayeeAllowlistPolicyClient,
};
pub use simple_threshold::SimpleThresholdAccountParams;
pub use spending_limit::SpendingLimitAccountParams;

// ---------------------------------------------------------------------------
// OZ building blocks wrapped as deployable contracts (same as the testnet ones)
// ---------------------------------------------------------------------------

#[contract]
pub struct Ed25519Verifier;

#[contractimpl]
impl Verifier for Ed25519Verifier {
    type KeyData = BytesN<32>;
    type SigData = BytesN<64>;

    fn verify(e: &Env, hash: Bytes, key_data: BytesN<32>, sig_data: BytesN<64>) -> bool {
        ed25519::verify(e, &hash, &key_data, &sig_data)
    }
    fn canonicalize_key(e: &Env, key_data: BytesN<32>) -> Bytes {
        ed25519::canonicalize_key(e, &key_data)
    }
    fn batch_canonicalize_key(e: &Env, key_data: Vec<BytesN<32>>) -> Vec<Bytes> {
        ed25519::batch_canonicalize_key(e, &key_data)
    }
}

#[contract]
pub struct SpendingLimitPolicy;

#[contractimpl]
impl Policy for SpendingLimitPolicy {
    type AccountParams = SpendingLimitAccountParams;
    fn enforce(e: &Env, c: Context, s: Vec<Signer>, r: ContextRule, a: Address) {
        spending_limit::enforce(e, &c, &s, &r, &a)
    }
    fn install(e: &Env, p: SpendingLimitAccountParams, r: ContextRule, a: Address) {
        spending_limit::install(e, &p, &r, &a)
    }
    fn uninstall(e: &Env, r: ContextRule, a: Address) {
        spending_limit::uninstall(e, &r, &a)
    }
}

#[contract]
pub struct ThresholdPolicy;

#[contractimpl]
impl Policy for ThresholdPolicy {
    type AccountParams = SimpleThresholdAccountParams;
    fn enforce(e: &Env, c: Context, s: Vec<Signer>, r: ContextRule, a: Address) {
        simple_threshold::enforce(e, &c, &s, &r, &a)
    }
    fn install(e: &Env, p: SimpleThresholdAccountParams, r: ContextRule, a: Address) {
        simple_threshold::install(e, &p, &r, &a)
    }
    fn uninstall(e: &Env, r: ContextRule, a: Address) {
        simple_threshold::uninstall(e, &r, &a)
    }
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/// An Ed25519 key registered on the smart account as an External signer.
pub struct Key {
    pub sk: SigningKey,
    pub signer: Signer,
}

impl Key {
    pub fn new(e: &Env, verifier: &Address) -> Self {
        let sk = SigningKey::generate(&mut rand::rngs::OsRng);
        let pk = Bytes::from_array(e, sk.verifying_key().as_bytes());
        Self {
            sk,
            signer: Signer::External(verifier.clone(), pk),
        }
    }
    pub fn sign(&self, e: &Env, msg: &BytesN<32>) -> Bytes {
        Bytes::from_array(e, &self.sk.sign(&msg.to_array()).to_bytes())
    }
}

// ---------------------------------------------------------------------------
// Constants used across tests (1 USDC = 10^7 stroops)
// ---------------------------------------------------------------------------

pub const USDC: i128 = 10_000_000;
pub const DAILY_LIMIT: i128 = 80 * USDC;
/// ~1 day at ~5s ledgers. On testnet the period is calibrated from
/// `getLatestLedger` (see scripts/lib/config.ts).
pub const PERIOD_LEDGERS: u32 = 17_280;
pub const PAYEE_DELAY: u32 = 720; // ~1 hour

pub const RULE_ADMIN: u32 = 0;
pub const RULE_DAILY: u32 = 1;
pub const RULE_COSIGN: u32 = 2;
pub const RULE_CONTACTS: u32 = 3;

/// Turn a contract error code into the `soroban_sdk::Error` tests compare to.
pub fn code(c: u32) -> Error {
    Error::from_contract_error(c)
}

/// (name, target contract, signers, ordered policies with install params)
pub type RuleSpec<'a> = (&'a str, Address, Vec<Signer>, std::vec::Vec<(Address, Val)>);

pub type CheckResult = Result<(), Result<Error, InvokeError>>;

/// A signed call through the smart account did not go through (auth or
/// policy rejection, or a token error).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rejected;

// ---------------------------------------------------------------------------
// The wallet
// ---------------------------------------------------------------------------

pub struct World {
    pub env: Env,
    pub verifier: Address,
    pub token: Address,
    pub account: Address,
    pub parent: Key,
    /// The Guardian's co-signing key (External signer on Rules 0 and 2).
    pub guardian: Key,
    /// The Guardian's on-chain identity for policy admin calls.
    pub guardian_addr: Address,
    /// The Parent's freeze-only "duress" identity (EmergencyFreeze owner).
    pub duress_addr: Address,
    pub freeze: Address,
    pub allowlist: Address,
    pub timelock: Address,
    pub guard: Address,
    pub spending: Address,
    pub threshold: Address,
    /// Trusted contacts chosen in the invite.
    pub electric: Address,
    pub guardian_payee: Address,
    nonce: Cell<i64>,
}

impl World {
    pub fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|l| {
            l.sequence_number = 1_000;
            l.timestamp = 1_766_000_000;
        });
        let verifier = env.register(Ed25519Verifier, ());
        let freeze = env.register(EmergencyFreezePolicy, ());
        let allowlist = env.register(PayeeAllowlistPolicy, ());
        let timelock = env.register(NewPayeeTimelockPolicy, ());
        let guard = env.register(FunctionGuardPolicy, ());
        let spending = env.register(SpendingLimitPolicy, ());
        let threshold = env.register(ThresholdPolicy, ());
        let token_admin = Address::generate(&env);
        let token = env
            .register_stellar_asset_contract_v2(token_admin)
            .address();

        Self::with_shared(
            env, verifier, token, freeze, allowlist, timelock, guard, spending, threshold,
        )
    }

    /// Builds a second, independent wallet that shares every policy contract
    /// with an existing one (storage isolation test).
    pub fn sibling(&self) -> Self {
        Self::with_shared(
            self.env.clone(),
            self.verifier.clone(),
            self.token.clone(),
            self.freeze.clone(),
            self.allowlist.clone(),
            self.timelock.clone(),
            self.guard.clone(),
            self.spending.clone(),
            self.threshold.clone(),
        )
    }

    fn with_shared(
        env: Env,
        verifier: Address,
        token: Address,
        freeze: Address,
        allowlist: Address,
        timelock: Address,
        guard: Address,
        spending: Address,
        threshold: Address,
    ) -> Self {
        let parent = Key::new(&env, &verifier);
        let guardian = Key::new(&env, &verifier);
        let guardian_addr = Address::generate(&env);
        let duress_addr = Address::generate(&env);
        let electric = Address::generate(&env);
        let guardian_payee = Address::generate(&env);

        // Rule 0 `admin` is created by the constructor with the Parent only.
        // Placeholder until the rule specs (which need the policy addresses) are known.
        let account = Address::generate(&env);

        let w = Self {
            env,
            verifier,
            token,
            account,
            parent,
            guardian,
            guardian_addr,
            duress_addr,
            freeze,
            allowlist,
            timelock,
            guard,
            spending,
            threshold,
            electric,
            guardian_payee,
            nonce: Cell::new(1),
        };
        let mut w = w;
        w.account = w.deploy_account();
        StellarAssetClient::new(&w.env, &w.token)
            .mock_all_auths()
            .mint(&w.account, &(1_000 * USDC));
        w
    }

    /// The SafeOrbit rule layout (spec section 3), Rules 1-3 in order with
    /// their policies in enforcement order.
    pub fn rule_specs(&self) -> std::vec::Vec<RuleSpec<'static>> {
        let e = &self.env;
        let freeze_params = FreezeParams {
            guardian: self.guardian_addr.clone(),
            owner: self.duress_addr.clone(),
        };
        let allow_params = AllowlistParams {
            guardian: self.guardian_addr.clone(),
            delay_ledgers: PAYEE_DELAY,
            initial_payees: vec![e, self.electric.clone(), self.guardian_payee.clone()],
        };

        // Policies run in insertion order. `add_context_rule` takes a Map,
        // which the host sorts by address, so each rule is created with its
        // FIRST policy and the rest are appended one by one with `add_policy`.
        let timelock_params = TimelockParams {
            allowlist: self.allowlist.clone(),
            guardian: self.guardian_addr.clone(),
        };
        let spend_params = SpendingLimitAccountParams {
            spending_limit: DAILY_LIMIT,
            period_ledgers: PERIOD_LEDGERS,
        };
        let rules: std::vec::Vec<RuleSpec> = std::vec![
            // Rule 1 daily-spend: Freeze -> Allowlist -> Timelock -> SpendingLimit
            (
                "daily-spend",
                self.token.clone(),
                vec![e, self.parent.signer.clone()],
                std::vec![
                    (self.freeze.clone(), freeze_params.clone().into_val(e)),
                    (self.allowlist.clone(), allow_params.clone().into_val(e)),
                    (self.timelock.clone(), timelock_params.into_val(e)),
                    (self.spending.clone(), spend_params.into_val(e)),
                ],
            ),
            // Rule 2 co-sign: Freeze -> Allowlist -> Threshold(2)
            (
                "co-sign",
                self.token.clone(),
                vec![e, self.parent.signer.clone(), self.guardian.signer.clone()],
                std::vec![
                    (self.freeze.clone(), freeze_params.into_val(e)),
                    (self.allowlist.clone(), allow_params.into_val(e)),
                    (
                        self.threshold.clone(),
                        SimpleThresholdAccountParams { threshold: 2 }.into_val(e)
                    ),
                ],
            ),
            // Rule 3 contacts: FunctionGuard only
            (
                "contacts",
                self.allowlist.clone(),
                vec![e, self.parent.signer.clone()],
                std::vec![(self.guard.clone(), ().into_val(e))],
            ),
        ];
        rules
    }

    /// One-transaction wallet creation (what the Zero-Setup Invite does):
    /// the constructor creates Rule 0 with the Parent, Rules 1-3, then adds
    /// the Guardian to Rule 0 LAST.
    fn deploy_account(&self) -> Address {
        let e = &self.env;
        let mut rules: Vec<RuleInit> = Vec::new(e);
        for (name, target, signers, policies) in self.rule_specs() {
            let mut ps: Vec<(Address, Val)> = Vec::new(e);
            for p in policies {
                ps.push_back(p);
            }
            rules.push_back((
                String::from_str(e, name),
                ContextRuleType::CallContract(target),
                signers,
                ps,
            ));
        }
        e.register(
            SafeOrbitAccount,
            (
                vec![e, self.parent.signer.clone()],
                rules,
                vec![e, self.guardian.signer.clone()],
            ),
        )
    }

    /// Incremental setup on an account that only has Rule 0 (Parent): the
    /// path scripts/setup-wallet.ts --incremental takes. Each step is an
    /// admin call authorized through Rule 0.
    pub fn deploy_account_incremental(&self) -> Address {
        let e = &self.env;
        let account = e.register(
            SafeOrbitAccount,
            (
                vec![e, self.parent.signer.clone()],
                Vec::<RuleInit>::new(e),
                Vec::<Signer>::new(e),
            ),
        );
        let acct = SafeOrbitAccountClient::new(e, &account);
        for (name, target, signers, policies) in self.rule_specs() {
            let mut first: Map<Address, Val> = Map::new(e);
            first.set(policies[0].0.clone(), policies[0].1);
            let rule = self.as_parent_admin(|| {
                acct.add_context_rule(
                    &ContextRuleType::CallContract(target),
                    &String::from_str(e, name),
                    &None,
                    &signers,
                    &first,
                )
            });
            for (policy, params) in policies.iter().skip(1) {
                self.as_parent_admin(|| acct.add_policy(&rule.id, policy, params));
            }
        }
        // LAST: Guardian joins Rule 0, so from now on admin changes need both.
        self.as_parent_admin(|| acct.add_signer(&RULE_ADMIN, &self.guardian.signer));
        account
    }

    /// Runs a setup call with mocked account auth (setup is exercised for
    /// real on testnet by scripts/setup-wallet.ts).
    fn as_parent_admin<T>(&self, f: impl FnOnce() -> T) -> T {
        self.env.mock_all_auths();
        let out = f();
        self.env.set_auths(&[]);
        out
    }

    pub fn next_nonce(&self) -> i64 {
        let n = self.nonce.get();
        self.nonce.set(n + 1);
        n
    }

    pub fn ledger(&self) -> u32 {
        self.env.ledger().sequence()
    }

    pub fn advance(&self, ledgers: u32) {
        self.env.ledger().with_mut(|l| {
            l.sequence_number += ledgers;
            l.timestamp += ledgers as u64 * 5;
        });
    }

    pub fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(who)
    }

    // -- contexts ----------------------------------------------------------

    pub fn transfer_ctx(&self, to: Val, amount: i128) -> Context {
        let e = &self.env;
        Context::Contract(ContractContext {
            contract: self.token.clone(),
            fn_name: Symbol::new(e, "transfer"),
            args: vec![e, self.account.clone().into_val(e), to, amount.into_val(e)],
        })
    }

    pub fn call_ctx(&self, contract: &Address, fn_name: &str, args: Vec<Val>) -> Context {
        Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.env, fn_name),
            args,
        })
    }

    // -- direct __check_auth (exact error codes) ---------------------------

    pub fn check_auth(
        &self,
        signers: &[&Key],
        rule_ids: &[u32],
        contexts: &[Context],
    ) -> CheckResult {
        let e = &self.env;
        let payload = BytesN::from_array(e, &rand::random::<[u8; 32]>());
        let mut ids = Vec::new(e);
        for id in rule_ids {
            ids.push_back(*id);
        }
        let preimage = AuthDigestPreimage {
            account: self.account.clone(),
            signature_payload: payload.clone(),
            context_rule_ids: ids.clone(),
        };
        let digest = preimage.digest(e);
        let mut sigs: Map<Signer, Bytes> = Map::new(e);
        for k in signers {
            sigs.set(k.signer.clone(), k.sign(e, &digest));
        }
        let mut ctxs = Vec::new(e);
        for c in contexts {
            ctxs.push_back(c.clone());
        }
        let auth = AuthPayload {
            signers: sigs,
            context_rule_ids: ids,
        };
        e.try_invoke_contract_check_auth::<Error>(&self.account, &payload, auth.into_val(e), &ctxs)
    }

    // -- real signed invocations through the account -------------------------

    fn signed_entry(
        &self,
        signers: &[&Key],
        rule_id: u32,
        invocation: SorobanAuthorizedInvocation,
    ) -> SorobanAuthorizationEntry {
        let e = &self.env;
        let nonce = self.next_nonce();
        let expiration = self.ledger() + 100;
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: XdrHash(e.ledger().get().network_id),
            nonce,
            signature_expiration_ledger: expiration,
            invocation: invocation.clone(),
        });
        let xdr = preimage.to_xdr(Limits::none()).unwrap();
        let payload = e.crypto().sha256(&Bytes::from_slice(e, &xdr)).to_bytes();
        let digest = AuthDigestPreimage {
            account: self.account.clone(),
            signature_payload: payload,
            context_rule_ids: vec![e, rule_id],
        }
        .digest(e);
        let mut sigs: Map<Signer, Bytes> = Map::new(e);
        for k in signers {
            sigs.set(k.signer.clone(), k.sign(e, &digest));
        }
        let auth = AuthPayload {
            signers: sigs,
            context_rule_ids: vec![e, rule_id],
        };
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::Address(SorobanAddressCredentials {
                address: (&self.account).into(),
                nonce,
                signature_expiration_ledger: expiration,
                signature: {
                    let v: Val = auth.into_val(e);
                    ScVal::try_from_val(e, &v).unwrap()
                },
            }),
            root_invocation: invocation,
        }
    }

    fn invocation(
        contract: &Address,
        fn_name: &str,
        args: std::vec::Vec<ScVal>,
    ) -> SorobanAuthorizedInvocation {
        SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: contract.into(),
                function_name: fn_name.try_into().unwrap(),
                args: args.try_into().unwrap(),
            }),
            sub_invocations: VecM::default(),
        }
    }

    fn sc(&self, v: Val) -> ScVal {
        ScVal::try_from_val(&self.env, &v).unwrap()
    }

    /// A real USDC `transfer` from the smart account, signed by `signers`
    /// selecting `rule_id`. Returns Ok(()) only if the money moved.
    pub fn transfer(
        &self,
        signers: &[&Key],
        rule_id: u32,
        to: &Address,
        amount: i128,
    ) -> Result<(), Rejected> {
        let e = &self.env;
        let args = std::vec![
            self.sc(self.account.clone().into_val(e)),
            self.sc(to.clone().into_val(e)),
            self.sc(amount.into_val(e)),
        ];
        let entry = self.signed_entry(
            signers,
            rule_id,
            Self::invocation(&self.token, "transfer", args),
        );
        e.set_auths(&[entry]);
        let res = e.try_invoke_contract::<(), Error>(
            &self.token,
            &Symbol::new(e, "transfer"),
            vec![
                e,
                self.account.clone().into_val(e),
                to.clone().into_val(e),
                amount.into_val(e),
            ],
        );
        e.set_auths(&[]);
        match res {
            Ok(Ok(())) => Ok(()),
            _ => Err(Rejected),
        }
    }

    /// The Parent adds a new contact through Rule 3 `contacts`.
    pub fn request_payee(&self, payee: &Address) -> Result<u32, Rejected> {
        let e = &self.env;
        let rule_id = RULE_DAILY;
        let args = std::vec![
            self.sc(self.account.clone().into_val(e)),
            self.sc(rule_id.into_val(e)),
            self.sc(payee.clone().into_val(e)),
        ];
        let entry = self.signed_entry(
            &[&self.parent],
            RULE_CONTACTS,
            Self::invocation(&self.allowlist, "request_payee", args),
        );
        e.set_auths(&[entry]);
        let res = e.try_invoke_contract::<u32, Error>(
            &self.allowlist,
            &Symbol::new(e, "request_payee"),
            vec![
                e,
                self.account.clone().into_val(e),
                rule_id.into_val(e),
                payee.clone().into_val(e),
            ],
        );
        e.set_auths(&[]);
        match res {
            Ok(Ok(v)) => Ok(v),
            _ => Err(Rejected),
        }
    }

    /// Calls `contract.fn_name(args)` authorized ONLY by `who` (a plain
    /// address such as the Guardian or the duress key). Returns the raw result
    /// so tests can assert exact error codes.
    ///
    /// Never pass the smart account itself as `who`: the Soroban test host
    /// replaces a mocked contract account's `__check_auth`, which would make
    /// later checks in the same test meaningless.
    pub fn call_as(
        &self,
        who: &Address,
        contract: &Address,
        fn_name: &str,
        args: Vec<Val>,
    ) -> Result<Result<Val, soroban_sdk::ConversionError>, Result<Error, InvokeError>> {
        self.call_as_nested(who, contract, fn_name, args, &[])
    }

    /// Like `call_as`, with nested authorized sub-invocations by `who`
    /// (e.g. `timelock.cancel` -> `allowlist.remove_payee`).
    pub fn call_as_nested(
        &self,
        who: &Address,
        contract: &Address,
        fn_name: &str,
        args: Vec<Val>,
        sub_invokes: &[MockAuthInvoke],
    ) -> Result<Result<Val, soroban_sdk::ConversionError>, Result<Error, InvokeError>> {
        assert_ne!(
            who, &self.account,
            "do not mock the smart account (see call_as)"
        );
        let e = &self.env;
        e.mock_auths(&[MockAuth {
            address: who,
            invoke: &MockAuthInvoke {
                contract,
                fn_name,
                args: args.clone(),
                sub_invokes,
            },
        }]);
        let res = e.try_invoke_contract::<Val, Error>(contract, &Symbol::new(e, fn_name), args);
        e.set_auths(&[]);
        res
    }

    pub fn freeze_client(&self) -> EmergencyFreezePolicyClient<'_> {
        EmergencyFreezePolicyClient::new(&self.env, &self.freeze)
    }
    pub fn allowlist_client(&self) -> PayeeAllowlistPolicyClient<'_> {
        PayeeAllowlistPolicyClient::new(&self.env, &self.allowlist)
    }
    pub fn timelock_client(&self) -> NewPayeeTimelockPolicyClient<'_> {
        NewPayeeTimelockPolicyClient::new(&self.env, &self.timelock)
    }
}

impl Default for World {
    fn default() -> Self {
        Self::new()
    }
}

/// Asserts that a check_auth result failed with exactly `expected`.
#[track_caller]
pub fn assert_code(res: CheckResult, expected: u32) {
    match res {
        Err(Ok(err)) => assert_eq!(err, code(expected), "unexpected error"),
        other => panic!("expected contract error {expected}, got {other:?}"),
    }
}

/// Same, for results of `World::call_as`.
#[track_caller]
pub fn assert_call_code(
    res: Result<Result<Val, soroban_sdk::ConversionError>, Result<Error, InvokeError>>,
    expected: u32,
) {
    match res {
        Err(Ok(err)) => assert_eq!(err, code(expected), "unexpected error"),
        Err(Err(e)) => panic!("expected contract error {expected}, got invoke error {e:?}"),
        Ok(_) => panic!("expected contract error {expected}, call succeeded"),
    }
}

/// Map helper so tests can build `Vec<Val>` arg lists quickly.
pub fn args(e: &Env, items: &[Val]) -> Vec<Val> {
    let mut v = Vec::new(e);
    for i in items {
        v.push_back(*i);
    }
    v
}
