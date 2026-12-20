//! # EmergencyFreezePolicy
//!
//! A SafeOrbit policy for OpenZeppelin Stellar Smart Account v0.8.0.
//!
//! * When a rule is frozen, `enforce` panics with `Frozen (5001)`, so no
//!   transfer can be authorized through that rule.
//! * `freeze` can be called by the Guardian or by the Owner (the Parent's
//!   freeze-only "duress" key). One call freezes every rule of the account that
//!   this policy is installed on (Rule 1 `daily-spend` and Rule 2 `co-sign`).
//! * `unfreeze` can only be called by the Guardian. An attacker holding the
//!   Parent's phone cannot unfreeze.
//! * Missing storage fails closed with `NotInstalled (5002)`.
//!
//! All state is isolated by `(smart_account, rule_id)`.
#![no_std]

use soroban_sdk::{
    auth::Context, contract, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, Signer},
};

const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const EXTEND_THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FreezeError {
    Frozen = 5001,
    NotInstalled = 5002,
    Unauthorized = 5003,
    NoSigner = 5004,
    AlreadyInstalled = 5005,
}

/// Install parameters passed by the smart account in `add_context_rule` /
/// `add_policy`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FreezeParams {
    pub guardian: Address,
    pub owner: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FreezeConfig {
    pub guardian: Address,
    pub owner: Address,
    pub frozen: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DataKey {
    /// Per-(account, rule) configuration.
    Config(Address, u32),
    /// Every rule id of an account that has this policy installed.
    Rules(Address),
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FreezeInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub guardian: Address,
    pub owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frozen {
    #[topic]
    pub smart_account: Address,
    pub caller: Address,
    pub rule_ids: Vec<u32>,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Unfrozen {
    #[topic]
    pub smart_account: Address,
    pub caller: Address,
    pub rule_ids: Vec<u32>,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FreezeUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contract]
pub struct EmergencyFreezePolicy;

fn read_config(e: &Env, account: &Address, rule_id: u32) -> Option<FreezeConfig> {
    let key = DataKey::Config(account.clone(), rule_id);
    let cfg: Option<FreezeConfig> = e.storage().persistent().get(&key);
    if cfg.is_some() {
        e.storage()
            .persistent()
            .extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
    }
    cfg
}

fn config_or_panic(e: &Env, account: &Address, rule_id: u32) -> FreezeConfig {
    read_config(e, account, rule_id)
        .unwrap_or_else(|| panic_with_error!(e, FreezeError::NotInstalled))
}

fn write_config(e: &Env, account: &Address, rule_id: u32, cfg: &FreezeConfig) {
    let key = DataKey::Config(account.clone(), rule_id);
    e.storage().persistent().set(&key, cfg);
    e.storage()
        .persistent()
        .extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
}

fn rules_of(e: &Env, account: &Address) -> Vec<u32> {
    e.storage()
        .persistent()
        .get(&DataKey::Rules(account.clone()))
        .unwrap_or_else(|| Vec::new(e))
}

fn write_rules(e: &Env, account: &Address, rules: &Vec<u32>) {
    let key = DataKey::Rules(account.clone());
    if rules.is_empty() {
        e.storage().persistent().remove(&key);
    } else {
        e.storage().persistent().set(&key, rules);
        e.storage()
            .persistent()
            .extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
    }
}

/// Sets `frozen` on every rule of `account` where `caller` is allowed to do
/// so. Returns the affected rule ids.
fn set_frozen(e: &Env, account: &Address, caller: &Address, frozen: bool) -> Vec<u32> {
    let mut changed = Vec::new(e);
    for id in rules_of(e, account).iter() {
        if let Some(mut cfg) = read_config(e, account, id) {
            let allowed = if frozen {
                *caller == cfg.guardian || *caller == cfg.owner
            } else {
                *caller == cfg.guardian
            };
            if allowed {
                cfg.frozen = frozen;
                write_config(e, account, id, &cfg);
                changed.push_back(id);
            }
        }
    }
    changed
}

#[contractimpl]
impl EmergencyFreezePolicy {
    /// Freezes the account. `caller` must be the Guardian or the Owner of
    /// `rule_id`; every rule of the account where `caller` has that role is
    /// frozen in the same call (Rule 1 and Rule 2).
    pub fn freeze(e: Env, account: Address, rule_id: u32, caller: Address) -> Vec<u32> {
        caller.require_auth();
        let cfg = config_or_panic(&e, &account, rule_id);
        if caller != cfg.guardian && caller != cfg.owner {
            panic_with_error!(&e, FreezeError::Unauthorized);
        }
        let rule_ids = set_frozen(&e, &account, &caller, true);
        Frozen {
            smart_account: account,
            caller,
            rule_ids: rule_ids.clone(),
        }
        .publish(&e);
        rule_ids
    }

    /// Unfreezes the account. Only the Guardian of `rule_id` may call this.
    pub fn unfreeze(e: Env, account: Address, rule_id: u32, caller: Address) -> Vec<u32> {
        caller.require_auth();
        let cfg = config_or_panic(&e, &account, rule_id);
        if caller != cfg.guardian {
            panic_with_error!(&e, FreezeError::Unauthorized);
        }
        let rule_ids = set_frozen(&e, &account, &caller, false);
        Unfrozen {
            smart_account: account,
            caller,
            rule_ids: rule_ids.clone(),
        }
        .publish(&e);
        rule_ids
    }

    pub fn is_frozen(e: Env, account: Address, rule_id: u32) -> bool {
        config_or_panic(&e, &account, rule_id).frozen
    }

    pub fn get_config(e: Env, account: Address, rule_id: u32) -> Option<FreezeConfig> {
        read_config(&e, &account, rule_id)
    }
}

#[contractimpl]
impl Policy for EmergencyFreezePolicy {
    type AccountParams = FreezeParams;

    fn enforce(
        e: &Env,
        _context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let cfg = config_or_panic(e, &smart_account, context_rule.id);
        if cfg.frozen {
            panic_with_error!(e, FreezeError::Frozen);
        }
        if authenticated_signers.is_empty() {
            panic_with_error!(e, FreezeError::NoSigner);
        }
    }

    fn install(
        e: &Env,
        install_params: FreezeParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if read_config(e, &smart_account, context_rule.id).is_some() {
            panic_with_error!(e, FreezeError::AlreadyInstalled);
        }
        let cfg = FreezeConfig {
            guardian: install_params.guardian.clone(),
            owner: install_params.owner.clone(),
            frozen: false,
        };
        write_config(e, &smart_account, context_rule.id, &cfg);
        let mut rules = rules_of(e, &smart_account);
        rules.push_back(context_rule.id);
        write_rules(e, &smart_account, &rules);
        FreezeInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            guardian: install_params.guardian,
            owner: install_params.owner,
        }
        .publish(e);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let cfg = config_or_panic(e, &smart_account, context_rule.id);
        // A frozen rule cannot be quietly removed (the removal itself would be
        // authorized by Rule 0, which needs the Guardian anyway).
        if cfg.frozen {
            panic_with_error!(e, FreezeError::Frozen);
        }
        e.storage()
            .persistent()
            .remove(&DataKey::Config(smart_account.clone(), context_rule.id));
        let mut rules = rules_of(e, &smart_account);
        if let Some(i) = rules.first_index_of(context_rule.id) {
            rules.remove(i);
        }
        write_rules(e, &smart_account, &rules);
        FreezeUninstalled {
            smart_account,
            context_rule_id: context_rule.id,
        }
        .publish(e);
    }
}
