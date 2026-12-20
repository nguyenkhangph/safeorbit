//! # SafeOrbitAccount
//!
//! A thin smart account built on OpenZeppelin `stellar-accounts` 0.8.0. All
//! authorization logic is OpenZeppelin's `do_check_auth`; SafeOrbit only adds:
//!
//! * a constructor that creates Rule 0 `admin` (`Default`) with the initial
//!   signers (the Parent; the Guardian is added LAST during setup), and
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

#[contract]
pub struct SafeOrbitAccount;

#[contractimpl]
impl SafeOrbitAccount {
    pub fn __constructor(e: &Env, signers: Vec<Signer>) {
        sa::add_context_rule(
            e,
            &ContextRuleType::Default,
            &String::from_str(e, "admin"),
            None,
            &signers,
            &Map::new(e),
        );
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
