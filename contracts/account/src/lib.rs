//! # SafeOrbitAccount
//!
//! A thin smart account built on OpenZeppelin `stellar-accounts` 0.8.0. All
//! authorization logic is OpenZeppelin's `do_check_auth`; SafeOrbit only adds:
//!
//! * a constructor that builds the whole SafeOrbit wallet in ONE transaction
//!   (Zero-Setup Invite): Rule 0 `admin` with the Parent, then Rules 1-3 with
//!   their policies in the exact order given, then the Guardian joins Rule 0
//!   LAST;
//! * a guard so Rule 0 can never be removed.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl,
    crypto::Hash,
    panic_with_error, Address, BytesN, Env, Map, String, Symbol, Val, Vec,
};
use stellar_accounts::smart_account::{
    self as sa, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType, ExecutionEntryPoint,
    Signer, SmartAccount, SmartAccountError,
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AccountError {
    CannotRemoveAdminRule = 5039,
}

pub const ADMIN_RULE_ID: u32 = 0;

/// One context rule created at construction:
/// `(name, context_type, signers, [(policy, install_params), ...])`.
///
/// Policies are installed in the order given (OZ `add_context_rule` takes a
/// map, which the host sorts by address, so the first policy is added with the
/// rule and the rest are appended in order).
pub type RuleInit = (String, ContextRuleType, Vec<Signer>, Vec<(Address, Val)>);

#[contract]
pub struct SafeOrbitAccount;

#[contractimpl]
impl SafeOrbitAccount {
    /// * `admin` - initial signers of Rule 0 `admin` (the Parent).
    /// * `rules` - Rules 1..n, created in order.
    /// * `late_admin` - signers added to Rule 0 LAST (the Guardian).
    pub fn __constructor(
        e: &Env,
        admin: Vec<Signer>,
        rules: Vec<RuleInit>,
        late_admin: Vec<Signer>,
    ) {
        sa::add_context_rule(
            e,
            &ContextRuleType::Default,
            &String::from_str(e, "admin"),
            None,
            &admin,
            &Map::new(e),
        );
        for (name, context_type, signers, policies) in rules.iter() {
            let mut first: Map<Address, Val> = Map::new(e);
            if let Some((policy, params)) = policies.get(0) {
                first.set(policy, params);
            }
            let created = sa::add_context_rule(e, &context_type, &name, None, &signers, &first);
            for (policy, params) in policies.iter().skip(1) {
                sa::add_policy(e, created.id, &policy, params);
            }
        }
        for s in late_admin.iter() {
            sa::add_signer(e, ADMIN_RULE_ID, &s);
        }
    }
}

#[contractimpl]
impl CustomAccountInterface for SafeOrbitAccount {
    type Error = SmartAccountError;
    type Signature = AuthPayload;

    fn __check_auth(
        e: Env,
        signature_payload: Hash<32>,
        signatures: AuthPayload,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        sa::do_check_auth(&e, &signature_payload, &signatures, &auth_contexts)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for SafeOrbitAccount {
    fn remove_context_rule(e: &Env, context_rule_id: u32) {
        e.current_contract_address().require_auth();
        if context_rule_id == ADMIN_RULE_ID {
            panic_with_error!(e, AccountError::CannotRemoveAdminRule);
        }
        sa::remove_context_rule(e, context_rule_id);
    }
}

#[contractimpl(contracttrait)]
impl ExecutionEntryPoint for SafeOrbitAccount {}
