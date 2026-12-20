//! # NewPayeeTimelockPolicy
//!
//! Newly requested payees must "cool down" before money can reach them. Reads
//! `unlock_ledger` from `PayeeAllowlistPolicy`; if the current ledger is
//! before it, `enforce` panics with `PayeeCoolingDown (5021)`.
//!
//! The Guardian can `fast_track` a pending payee (1-tap approval) or `cancel`
//! it, which removes it from the allowlist.
//!
//! Time is measured in ledgers (`e.ledger().sequence()`), never wall-clock
//! timestamps. All state is isolated by `(smart_account, rule_id)`.
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, Address, Env, TryFromVal, Vec,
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
pub enum TimelockError {
    PayeeCoolingDown = 5021,
    NotInstalled = 5022,
    UnsupportedFunction = 5023,
    NoSigner = 5024,
    PayeeUnknown = 5025,
    NotPending = 5026,
    AlreadyInstalled = 5027,
    InvalidRecipient = 5028,
}

/// Mirror of `PayeeAllowlistPolicy::PayeeEntry` (same XDR shape).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PayeeEntry {
    pub unlock_ledger: u32,
}

/// The subset of `PayeeAllowlistPolicy` this policy calls.
#[allow(dead_code)]
#[contractclient(name = "AllowlistClient")]
pub trait AllowlistInterface {
    fn get_payee(e: Env, account: Address, rule_id: u32, payee: Address) -> Option<PayeeEntry>;
    fn list_payees(e: Env, account: Address, rule_id: u32) -> Vec<Address>;
    fn remove_payee(e: Env, account: Address, rule_id: u32, payee: Address);
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TimelockParams {
    pub allowlist: Address,
    pub guardian: Address,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingPayee {
    pub payee: Address,
    pub unlock_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DataKey {
    Config(Address, u32),
    /// Value: the `unlock_ledger` of the entry that was fast-tracked. A later,
    /// re-requested entry has a different unlock ledger and is not covered.
    FastTrack(Address, u32, Address),
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FastTracked {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub payee: Address,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cancelled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub payee: Address,
}

#[contract]
pub struct NewPayeeTimelockPolicy;

fn config(e: &Env, account: &Address, rule_id: u32) -> TimelockParams {
    let key = DataKey::Config(account.clone(), rule_id);
    let cfg: TimelockParams = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, TimelockError::NotInstalled));
    e.storage()
        .persistent()
        .extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
    cfg
}

fn fast_tracked_at(e: &Env, account: &Address, rule_id: u32, payee: &Address) -> Option<u32> {
    e.storage()
        .persistent()
        .get(&DataKey::FastTrack(account.clone(), rule_id, payee.clone()))
}

fn is_unlocked(
    e: &Env,
    account: &Address,
    rule_id: u32,
    payee: &Address,
    entry: &PayeeEntry,
) -> bool {
    e.ledger().sequence() >= entry.unlock_ledger
        || fast_tracked_at(e, account, rule_id, payee) == Some(entry.unlock_ledger)
}

fn recipient(e: &Env, context: &Context) -> Address {
    match context {
        Context::Contract(ContractContext { fn_name, args, .. }) => {
            if *fn_name != symbol_short!("transfer") {
                panic_with_error!(e, TimelockError::UnsupportedFunction);
            }
            let to = args
                .get(1)
                .unwrap_or_else(|| panic_with_error!(e, TimelockError::InvalidRecipient));
            Address::try_from_val(e, &to)
                .unwrap_or_else(|_| panic_with_error!(e, TimelockError::InvalidRecipient))
        }
        _ => panic_with_error!(e, TimelockError::UnsupportedFunction),
    }
}

#[contractimpl]
impl NewPayeeTimelockPolicy {
    /// Guardian 1-tap approval: the pending payee becomes usable immediately.
    pub fn fast_track(e: Env, account: Address, rule_id: u32, payee: Address) {
        let cfg = config(&e, &account, rule_id);
        cfg.guardian.require_auth();
        let entry = AllowlistClient::new(&e, &cfg.allowlist)
            .get_payee(&account, &rule_id, &payee)
            .unwrap_or_else(|| panic_with_error!(&e, TimelockError::PayeeUnknown));
        let key = DataKey::FastTrack(account.clone(), rule_id, payee.clone());
        e.storage().persistent().set(&key, &entry.unlock_ledger);
        e.storage()
            .persistent()
            .extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
        FastTracked {
            smart_account: account,
            context_rule_id: rule_id,
            payee,
        }
        .publish(&e);
    }

    /// Guardian rejects a pending payee: it is removed from the allowlist.
    pub fn cancel(e: Env, account: Address, rule_id: u32, payee: Address) {
        let cfg = config(&e, &account, rule_id);
        cfg.guardian.require_auth();
        let allowlist = AllowlistClient::new(&e, &cfg.allowlist);
        let entry = allowlist
            .get_payee(&account, &rule_id, &payee)
            .unwrap_or_else(|| panic_with_error!(&e, TimelockError::PayeeUnknown));
        if is_unlocked(&e, &account, rule_id, &payee, &entry) {
            panic_with_error!(&e, TimelockError::NotPending);
        }
        allowlist.remove_payee(&account, &rule_id, &payee);
        e.storage().persistent().remove(&DataKey::FastTrack(
            account.clone(),
            rule_id,
            payee.clone(),
        ));
        Cancelled {
            smart_account: account,
            context_rule_id: rule_id,
            payee,
        }
        .publish(&e);
    }

    /// Payees still cooling down (not fast-tracked).
    pub fn pending(e: Env, account: Address, rule_id: u32) -> Vec<PendingPayee> {
        let cfg = config(&e, &account, rule_id);
        let allowlist = AllowlistClient::new(&e, &cfg.allowlist);
        let mut out = Vec::new(&e);
        for payee in allowlist.list_payees(&account, &rule_id).iter() {
            if let Some(entry) = allowlist.get_payee(&account, &rule_id, &payee) {
                if !is_unlocked(&e, &account, rule_id, &payee, &entry) {
                    out.push_back(PendingPayee {
                        payee,
                        unlock_ledger: entry.unlock_ledger,
                    });
                }
            }
        }
        out
    }

    pub fn get_config(e: Env, account: Address, rule_id: u32) -> TimelockParams {
        config(&e, &account, rule_id)
    }
}

#[contractimpl]
impl Policy for NewPayeeTimelockPolicy {
    type AccountParams = TimelockParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() {
            panic_with_error!(e, TimelockError::NoSigner);
        }
        let cfg = config(e, &smart_account, context_rule.id);
        let to = recipient(e, &context);
        let entry = AllowlistClient::new(e, &cfg.allowlist)
            .get_payee(&smart_account, &context_rule.id, &to)
            .unwrap_or_else(|| panic_with_error!(e, TimelockError::PayeeUnknown));
        if !is_unlocked(e, &smart_account, context_rule.id, &to, &entry) {
            panic_with_error!(e, TimelockError::PayeeCoolingDown);
        }
    }

    fn install(
        e: &Env,
        install_params: TimelockParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let key = DataKey::Config(smart_account, context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, TimelockError::AlreadyInstalled);
        }
        e.storage().persistent().set(&key, &install_params);
        e.storage()
            .persistent()
            .extend_ttl(&key, EXTEND_THRESHOLD, EXTEND_TO);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        config(e, &smart_account, context_rule.id);
        e.storage()
            .persistent()
            .remove(&DataKey::Config(smart_account, context_rule.id));
    }
}
