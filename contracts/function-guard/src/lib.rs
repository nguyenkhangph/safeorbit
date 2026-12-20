//! # FunctionGuardPolicy (stateless)
//!
//! Attached to Rule 3 `contacts` (`CallContract(PayeeAllowlist)`, Parent
//! only). It lets the Parent call exactly one function on the allowlist
//! contract: `request_payee(account = self, ...)`. Everything else, such as
//! `uninstall` or `remove_payee`, panics with `FunctionNotAllowed (5031)`.
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractimpl, panic_with_error, Address, Env, Symbol, TryFromVal, Val,
    Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, Signer},
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    FunctionNotAllowed = 5031,
    NoSigner = 5032,
    WrongAccount = 5033,
}

#[contract]
pub struct FunctionGuardPolicy;

#[contractimpl]
impl Policy for FunctionGuardPolicy {
    type AccountParams = Val;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        _context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() {
            panic_with_error!(e, GuardError::NoSigner);
        }
        let Context::Contract(ContractContext { fn_name, args, .. }) = context else {
            panic_with_error!(e, GuardError::FunctionNotAllowed);
        };
        if fn_name != Symbol::new(e, "request_payee") {
            panic_with_error!(e, GuardError::FunctionNotAllowed);
        }
        // The account argument must be this smart account.
        let account = args
            .get(0)
            .and_then(|v| Address::try_from_val(e, &v).ok())
            .unwrap_or_else(|| panic_with_error!(e, GuardError::WrongAccount));
        if account != smart_account {
            panic_with_error!(e, GuardError::WrongAccount);
        }
    }

    fn install(e: &Env, _install_params: Val, _context_rule: ContextRule, smart_account: Address) {
        let _ = e;
        smart_account.require_auth();
    }

    fn uninstall(e: &Env, _context_rule: ContextRule, smart_account: Address) {
        let _ = e;
        smart_account.require_auth();
    }
}
