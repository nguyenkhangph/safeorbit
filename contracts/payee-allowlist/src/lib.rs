//! # PayeeAllowlistPolicy
//!
//! Only lets the smart account `transfer` tokens to payees on its trusted
//! contact list.
//!
//! * `enforce` requires a non-empty signer set (`NoSigner 5013`), the function
//!   `transfer` (`UnsupportedFunction 5012`), a plain `Address` recipient in
//!   `args[1]` (muxed `M...` recipients fail closed with
//!   `InvalidRecipient 5014`) and a recipient on the list
//!   (`PayeeNotAllowed 5011`).
//! * `request_payee` is called by the smart account itself (via Rule 3
//!   `contacts`) and adds a payee with
//!   `unlock_ledger = current_ledger + delay`. The cooling-down period itself
//!   is enforced by `NewPayeeTimelockPolicy`.
//! * `remove_payee` is Guardian-only.
//!
//! All state is isolated by `(smart_account, rule_id)`.
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, Env, TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, Signer},
};

const DAY_IN_LEDGERS: u32 = 17_280;
const EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;
const EXTEND_THRESHOLD: u32 = EXTEND_TO - DAY_IN_LEDGERS;
/// Upper bound on contacts per rule, keeps `enforce` and views cheap.
pub const MAX_PAYEES: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AllowlistError {
    PayeeNotAllowed = 5011,
    UnsupportedFunction = 5012,
    NoSigner = 5013,
    InvalidRecipient = 5014,
    NotInstalled = 5015,
    Unauthorized = 5016,
    AlreadyInstalled = 5017,
    TooManyPayees = 5018,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AllowlistParams {
    pub guardian: Address,
    /// Cooling-down period for newly requested payees, in ledgers.
    pub delay_ledgers: u32,
    /// Pre-approved contacts chosen by the Guardian in the invite. They are
    /// unlocked immediately.
    pub initial_payees: Vec<Address>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PayeeEntry {
    pub unlock_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DataKey {
    Guardian(Address, u32),
    Delay(Address, u32),
    Payee(Address, u32, Address),
    /// Index of payees per (account, rule), used by views.
    Payees(Address, u32),
    /// Every rule id of an account that has this policy installed.
    Rules(Address),
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PayeeRequested {
    #[topic]
    pub smart_account: Address,
    pub payee: Address,
    pub unlock_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PayeeRemoved {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub payee: Address,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AllowlistInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub guardian: Address,
    pub delay_ledgers: u32,
}

#[contract]
pub struct PayeeAllowlistPolicy;

fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(e: &Env, key: &K) {
    e.storage()
        .persistent()
        .extend_ttl(key, EXTEND_THRESHOLD, EXTEND_TO);
}

fn guardian_of(e: &Env, account: &Address, rule_id: u32) -> Address {
    let key = DataKey::Guardian(account.clone(), rule_id);
    let g: Address = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, AllowlistError::NotInstalled));
    bump(e, &key);
    g
}

fn delay_of(e: &Env, account: &Address, rule_id: u32) -> u32 {
    let key = DataKey::Delay(account.clone(), rule_id);
    let d: u32 = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, AllowlistError::NotInstalled));
    bump(e, &key);
    d
}

fn payees_of(e: &Env, account: &Address, rule_id: u32) -> Vec<Address> {
    e.storage()
        .persistent()
        .get(&DataKey::Payees(account.clone(), rule_id))
        .unwrap_or_else(|| Vec::new(e))
}

fn rules_of(e: &Env, account: &Address) -> Vec<u32> {
    e.storage()
        .persistent()
        .get(&DataKey::Rules(account.clone()))
        .unwrap_or_else(|| Vec::new(e))
}

fn set_vec<T>(e: &Env, key: &DataKey, v: &Vec<T>)
where
    T: soroban_sdk::IntoVal<Env, soroban_sdk::Val> + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    if v.is_empty() {
        e.storage().persistent().remove(key);
    } else {
        e.storage().persistent().set(key, v);
        bump(e, key);
    }
}

fn get_entry(e: &Env, account: &Address, rule_id: u32, payee: &Address) -> Option<PayeeEntry> {
    let key = DataKey::Payee(account.clone(), rule_id, payee.clone());
    let entry: Option<PayeeEntry> = e.storage().persistent().get(&key);
    if entry.is_some() {
        bump(e, &key);
    }
    entry
}

fn put_payee(e: &Env, account: &Address, rule_id: u32, payee: &Address, unlock_ledger: u32) {
    let key = DataKey::Payee(account.clone(), rule_id, payee.clone());
    let mut list = payees_of(e, account, rule_id);
    if !list.contains(payee) {
        if list.len() >= MAX_PAYEES {
            panic_with_error!(e, AllowlistError::TooManyPayees);
        }
        list.push_back(payee.clone());
        set_vec(e, &DataKey::Payees(account.clone(), rule_id), &list);
    }
    e.storage()
        .persistent()
        .set(&key, &PayeeEntry { unlock_ledger });
    bump(e, &key);
}

fn drop_payee(e: &Env, account: &Address, rule_id: u32, payee: &Address) {
    e.storage()
        .persistent()
        .remove(&DataKey::Payee(account.clone(), rule_id, payee.clone()));
    let mut list = payees_of(e, account, rule_id);
    if let Some(i) = list.first_index_of(payee) {
        list.remove(i);
    }
    set_vec(e, &DataKey::Payees(account.clone(), rule_id), &list);
}

/// Extracts and validates the recipient of a `transfer` context. Shared by the
/// allowlist and exported for tests.
pub fn transfer_recipient(e: &Env, context: &Context) -> Address {
    match context {
        Context::Contract(ContractContext { fn_name, args, .. }) => {
            if *fn_name != symbol_short!("transfer") {
                panic_with_error!(e, AllowlistError::UnsupportedFunction);
            }
            let to = args
                .get(1)
                .unwrap_or_else(|| panic_with_error!(e, AllowlistError::InvalidRecipient));
            // A muxed `M...` value is not a plain `Address` and fails here:
            // fail closed rather than guess the base account.
            Address::try_from_val(e, &to)
                .unwrap_or_else(|_| panic_with_error!(e, AllowlistError::InvalidRecipient))
        }
        _ => panic_with_error!(e, AllowlistError::UnsupportedFunction),
    }
}

#[contractimpl]
impl PayeeAllowlistPolicy {
    /// Adds `payee` to every rule of `account` that uses this policy, with a
    /// cooling-down period. Must be authorized by the smart account itself
    /// (Rule 3 `contacts`, guarded by `FunctionGuardPolicy`).
    ///
    /// An existing payee keeps its current unlock ledger, so re-requesting a
    /// trusted contact cannot reset or shorten anything.
    pub fn request_payee(e: Env, account: Address, rule_id: u32, payee: Address) -> u32 {
        account.require_auth();
        // `rule_id` must be a rule this account installed the policy on.
        let delay = delay_of(&e, &account, rule_id);
        let unlock_ledger = e.ledger().sequence().saturating_add(delay);
        for id in rules_of(&e, &account).iter() {
            if get_entry(&e, &account, id, &payee).is_none() {
                put_payee(&e, &account, id, &payee, unlock_ledger);
            }
        }
        PayeeRequested {
            smart_account: account,
            payee,
            unlock_ledger,
        }
        .publish(&e);
        unlock_ledger
    }

    /// Removes `payee` from every rule of `account` guarded by the same
    /// Guardian. Guardian-only.
    pub fn remove_payee(e: Env, account: Address, rule_id: u32, payee: Address) {
        let guardian = guardian_of(&e, &account, rule_id);
        guardian.require_auth();
        for id in rules_of(&e, &account).iter() {
            let g: Option<Address> = e
                .storage()
                .persistent()
                .get(&DataKey::Guardian(account.clone(), id));
            if g.as_ref() == Some(&guardian) {
                drop_payee(&e, &account, id, &payee);
                PayeeRemoved {
                    smart_account: account.clone(),
                    context_rule_id: id,
                    payee: payee.clone(),
                }
                .publish(&e);
            }
        }
    }

    pub fn is_allowed(e: Env, account: Address, rule_id: u32, payee: Address) -> bool {
        get_entry(&e, &account, rule_id, &payee).is_some()
    }

    pub fn get_payee(e: Env, account: Address, rule_id: u32, payee: Address) -> Option<PayeeEntry> {
        get_entry(&e, &account, rule_id, &payee)
    }

    pub fn list_payees(e: Env, account: Address, rule_id: u32) -> Vec<Address> {
        payees_of(&e, &account, rule_id)
    }

    pub fn get_guardian(e: Env, account: Address, rule_id: u32) -> Address {
        guardian_of(&e, &account, rule_id)
    }

    pub fn get_delay(e: Env, account: Address, rule_id: u32) -> u32 {
        delay_of(&e, &account, rule_id)
    }
}

#[contractimpl]
impl Policy for PayeeAllowlistPolicy {
    type AccountParams = AllowlistParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() {
            panic_with_error!(e, AllowlistError::NoSigner);
        }
        // Fail closed if not installed.
        guardian_of(e, &smart_account, context_rule.id);
        let to = transfer_recipient(e, &context);
        if get_entry(e, &smart_account, context_rule.id, &to).is_none() {
            panic_with_error!(e, AllowlistError::PayeeNotAllowed);
        }
    }

    fn install(
        e: &Env,
        install_params: AllowlistParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let gkey = DataKey::Guardian(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&gkey) {
            panic_with_error!(e, AllowlistError::AlreadyInstalled);
        }
        e.storage()
            .persistent()
            .set(&gkey, &install_params.guardian);
        bump(e, &gkey);
        let dkey = DataKey::Delay(smart_account.clone(), context_rule.id);
        e.storage()
            .persistent()
            .set(&dkey, &install_params.delay_ledgers);
        bump(e, &dkey);
        let now = e.ledger().sequence();
        for p in install_params.initial_payees.iter() {
            put_payee(e, &smart_account, context_rule.id, &p, now);
        }
        let mut rules = rules_of(e, &smart_account);
        rules.push_back(context_rule.id);
        set_vec(e, &DataKey::Rules(smart_account.clone()), &rules);
        AllowlistInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            guardian: install_params.guardian,
            delay_ledgers: install_params.delay_ledgers,
        }
        .publish(e);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        guardian_of(e, &smart_account, context_rule.id);
        for p in payees_of(e, &smart_account, context_rule.id).iter() {
            e.storage().persistent().remove(&DataKey::Payee(
                smart_account.clone(),
                context_rule.id,
                p,
            ));
        }
        for key in [
            DataKey::Payees(smart_account.clone(), context_rule.id),
            DataKey::Guardian(smart_account.clone(), context_rule.id),
            DataKey::Delay(smart_account.clone(), context_rule.id),
        ] {
            e.storage().persistent().remove(&key);
        }
        let mut rules = rules_of(e, &smart_account);
        if let Some(i) = rules.first_index_of(context_rule.id) {
            rules.remove(i);
        }
        set_vec(e, &DataKey::Rules(smart_account), &rules);
    }
}
