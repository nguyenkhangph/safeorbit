//! Cross-language test vectors. The TypeScript client (core/src/scval.ts)
//! must produce byte-identical XDR for these values; core/src/vectors.test.ts
//! asserts the same hex strings.
use safeorbit_test_utils::*;
use soroban_sdk::{map, vec, xdr::ToXdr, Address, Bytes, BytesN, Env, IntoVal, Map, Val};
use stellar_accounts::smart_account::{AuthDigestPreimage, AuthPayload, ContextRuleType, Signer};

const ACCOUNT: &str = "CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526";
const VERIFIER: &str = "CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ";
const POLICY: &str = "CABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGCK3";
const GUARDIAN: &str = "GACAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAJJHP";

fn hex(b: &Bytes) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn xdr_hex<T: IntoVal<Env, Val>>(e: &Env, v: T) -> String {
    let val: Val = v.into_val(e);
    hex(&val.to_xdr(e))
}

#[test]
fn vectors() {
    let e = Env::default();
    let account = Address::from_str(&e, ACCOUNT);
    let verifier = Address::from_str(&e, VERIFIER);
    let policy = Address::from_str(&e, POLICY);
    let guardian = Address::from_str(&e, GUARDIAN);

    let preimage = AuthDigestPreimage {
        account: account.clone(),
        signature_payload: BytesN::from_array(&e, &[7u8; 32]),
        context_rule_ids: vec![&e, 1u32],
    };
    let digest = preimage.digest(&e);
    let digest_hex: String = digest
        .to_array()
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect();

    let s_a = Signer::External(verifier.clone(), Bytes::from_array(&e, &[0xaa; 32]));
    let s_b = Signer::External(verifier.clone(), Bytes::from_array(&e, &[0x11; 32]));
    let payload = AuthPayload {
        signers: map![
            &e,
            (s_a, Bytes::from_array(&e, &[1u8; 64])),
            (s_b, Bytes::from_array(&e, &[2u8; 64]))
        ],
        context_rule_ids: vec![&e, 2u32],
    };

    let freeze = FreezeParams {
        guardian: guardian.clone(),
        owner: account.clone(),
    };
    let allow = AllowlistParams {
        guardian: guardian.clone(),
        delay_ledgers: 720,
        initial_payees: vec![&e, guardian.clone()],
    };
    let spend = SpendingLimitAccountParams {
        spending_limit: 800_000_000,
        period_ledgers: 17_280,
    };
    let rule_type = ContextRuleType::CallContract(policy.clone());
    let mut policies: Map<Address, Val> = Map::new(&e);
    policies.set(policy.clone(), freeze.clone().into_val(&e));
    policies.set(account.clone(), ().into_val(&e));

    println!("VECTOR digest {digest_hex}");
    println!("VECTOR preimage {}", xdr_hex(&e, preimage));
    println!("VECTOR auth_payload {}", xdr_hex(&e, payload));
    println!("VECTOR freeze_params {}", xdr_hex(&e, freeze));
    println!("VECTOR allowlist_params {}", xdr_hex(&e, allow));
    println!("VECTOR spending_params {}", xdr_hex(&e, spend));
    println!("VECTOR rule_type {}", xdr_hex(&e, rule_type));
    println!("VECTOR policies_map {}", xdr_hex(&e, policies));
}

mod signing {
    use super::*;
    use ed25519_dalek::{Signer as _, SigningKey};
    use soroban_sdk::vec;
    use soroban_sdk::xdr::{
        Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs,
        Limits, ScVal, SorobanAuthorizedFunction, SorobanAuthorizedInvocation, VecM, WriteXdr,
    };
    use soroban_sdk::{String as SString, TryFromVal};

    fn sc<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
        let val: Val = v.into_val(e);
        ScVal::try_from_val(e, &val).unwrap()
    }

    /// A Rule 1 transfer entry signed by a fixed Parent key; TS must produce
    /// the identical AuthPayload (core/src/vectors.test.ts).
    #[test]
    fn signed_transfer_vector() {
        let e = Env::default();
        let account = Address::from_str(&e, ACCOUNT);
        let token = Address::from_str(&e, POLICY);
        let to = Address::from_str(&e, GUARDIAN);
        let verifier = Address::from_str(&e, VERIFIER);
        let sk = SigningKey::from_bytes(&[9u8; 32]);
        let signer = Signer::External(
            verifier,
            Bytes::from_array(&e, sk.verifying_key().as_bytes()),
        );

        let invocation = SorobanAuthorizedInvocation {
            function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
                contract_address: (&token).into(),
                function_name: "transfer".try_into().unwrap(),
                args: std::vec![sc(&e, account.clone()), sc(&e, to), sc(&e, 200_000_000i128)]
                    .try_into()
                    .unwrap(),
            }),
            sub_invocations: VecM::default(),
        };
        let network_id = e
            .crypto()
            .sha256(&Bytes::from_slice(&e, b"Test SDF Network ; September 2015"));
        let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
            network_id: XdrHash(network_id.to_array()),
            nonce: 42,
            signature_expiration_ledger: 1000,
            invocation,
        });
        let payload = e
            .crypto()
            .sha256(&Bytes::from_slice(
                &e,
                &preimage.to_xdr(Limits::none()).unwrap(),
            ))
            .to_bytes();
        let digest = AuthDigestPreimage {
            account,
            signature_payload: payload,
            context_rule_ids: vec![&e, 1u32],
        }
        .digest(&e);
        let sig = Bytes::from_array(&e, &sk.sign(&digest.to_array()).to_bytes());
        let auth = AuthPayload {
            signers: map![&e, (signer, sig)],
            context_rule_ids: vec![&e, 1u32],
        };
        println!("VECTOR signed_transfer {}", xdr_hex(&e, auth));
    }

    /// Constructor arguments of SafeOrbitAccount for a fixed wallet.
    #[test]
    fn constructor_vector() {
        let e = Env::default();
        let a = |s: &str| Address::from_str(&e, s);
        let verifier = a(VERIFIER);
        let parent = Signer::External(verifier.clone(), Bytes::from_array(&e, &[0x22; 32]));
        let guardian_signer = Signer::External(verifier, Bytes::from_array(&e, &[0x33; 32]));
        let (g, acct, pol) = (a(GUARDIAN), a(ACCOUNT), a(POLICY));
        let freeze = FreezeParams {
            guardian: g.clone(),
            owner: acct.clone(),
        };
        let allow = AllowlistParams {
            guardian: g.clone(),
            delay_ledgers: 720,
            initial_payees: vec![&e, g.clone()],
        };
        let tl = TimelockParams {
            allowlist: pol.clone(),
            guardian: g.clone(),
        };
        let sl = SpendingLimitAccountParams {
            spending_limit: 800_000_000,
            period_ledgers: 17_280,
        };
        let th = SimpleThresholdAccountParams { threshold: 2 };
        let p = |x: &Address, v: Val| (x.clone(), v);
        let rules: soroban_sdk::Vec<RuleInit> = vec![
            &e,
            (
                SString::from_str(&e, "daily-spend"),
                ContextRuleType::CallContract(pol.clone()),
                vec![&e, parent.clone()],
                vec![
                    &e,
                    p(&pol, freeze.clone().into_val(&e)),
                    p(&pol, allow.clone().into_val(&e)),
                    p(&pol, tl.into_val(&e)),
                    p(&pol, sl.into_val(&e)),
                ],
            ),
            (
                SString::from_str(&e, "co-sign"),
                ContextRuleType::CallContract(pol.clone()),
                vec![&e, parent.clone(), guardian_signer.clone()],
                vec![
                    &e,
                    p(&pol, freeze.into_val(&e)),
                    p(&pol, allow.into_val(&e)),
                    p(&pol, th.into_val(&e)),
                ],
            ),
            (
                SString::from_str(&e, "contacts"),
                ContextRuleType::CallContract(pol.clone()),
                vec![&e, parent.clone()],
                vec![&e, p(&pol, ().into_val(&e))],
            ),
        ];
        println!("VECTOR ctor_admin {}", xdr_hex(&e, vec![&e, parent]));
        println!("VECTOR ctor_rules {}", xdr_hex(&e, rules));
        println!(
            "VECTOR ctor_late {}",
            xdr_hex(&e, vec![&e, guardian_signer])
        );
    }
}

/// Contract id of createCustomContract(deployer, salt) on testnet.
#[test]
fn contract_id_vector() {
    use soroban_sdk::testutils::Ledger as _;
    let e = Env::default();
    let nid = e
        .crypto()
        .sha256(&Bytes::from_slice(&e, b"Test SDF Network ; September 2015"));
    e.ledger().with_mut(|l| l.network_id = nid.to_array());
    let deployer = Address::from_str(&e, GUARDIAN);
    let id = e
        .deployer()
        .with_address(deployer, BytesN::from_array(&e, &[5u8; 32]))
        .deployed_address();
    println!("VECTOR contract_id {}", id.to_string().to_string());
}
