//! Install / uninstall lifecycle and the fail-closed NotInstalled paths.
use safeorbit_test_utils::*;
use soroban_sdk::{testutils::Address as _, vec, Address, IntoVal};

/// Installing a policy twice on the same (account, rule) is rejected.
#[test]
fn double_install_rejected() {
    let w = World::new();
    let e = &w.env;
    let acct = SafeOrbitAccountClient::new(e, &w.account);
    e.mock_all_auths();
    let freeze = FreezeParams {
        guardian: w.guardian_addr.clone(),
        owner: w.duress_addr.clone(),
    };
    let r = acct.try_add_policy(&RULE_DAILY, &w.freeze, &freeze.into_val(e));
    assert!(
        r.is_err(),
        "duplicate policy in a rule is rejected by OZ (3009)"
    );
}

/// Removing the freeze policy while frozen is impossible, so a coerced
/// Guardian+Parent pair cannot silently drop the freeze either.
#[test]
fn cannot_uninstall_freeze_while_frozen() {
    let w = World::new();
    let e = &w.env;
    w.call_as(
        &w.guardian_addr,
        &w.freeze,
        "freeze",
        args(
            e,
            &[
                w.account.clone().into_val(e),
                RULE_DAILY.into_val(e),
                w.guardian_addr.clone().into_val(e),
            ],
        ),
    )
    .unwrap()
    .unwrap();
    let acct = SafeOrbitAccountClient::new(e, &w.account);
    let freeze_id = acct.get_policy_id(&w.freeze);
    e.mock_all_auths();
    acct.remove_policy(&RULE_DAILY, &freeze_id);
    // OZ calls uninstall via try_uninstall: the rule loses the policy, but
    // the policy's own frozen state is kept (uninstall panicked and rolled back).
    e.set_auths(&[]);
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
}

/// Every stateful policy fails closed for an account it never saw.
#[test]
fn views_fail_closed_for_unknown_accounts() {
    let w = World::new();
    let e = &w.env;
    let ghost = Address::generate(e);
    assert!(w.freeze_client().try_is_frozen(&ghost, &1).is_err());
    assert!(w.allowlist_client().try_get_guardian(&ghost, &1).is_err());
    assert!(w.timelock_client().try_pending(&ghost, &1).is_err());
    assert!(!w.allowlist_client().is_allowed(&ghost, &1, &w.electric));
}

/// The trusted contacts from the invite are unlocked immediately.
#[test]
fn initial_contacts_are_unlocked() {
    let w = World::new();
    let list = w.allowlist_client().list_payees(&w.account, &RULE_DAILY);
    assert_eq!(
        list,
        vec![&w.env, w.electric.clone(), w.guardian_payee.clone()]
    );
    assert_eq!(
        w.timelock_client().pending(&w.account, &RULE_DAILY).len(),
        0
    );
    w.transfer(&[&w.parent], RULE_DAILY, &w.guardian_payee, 5 * USDC)
        .unwrap();
}

/// Policies are stored in the spec's order (insertion order), not address
/// order: Freeze -> Allowlist -> Timelock -> SpendingLimit.
#[test]
fn policy_order_matches_spec() {
    let w = World::new();
    let acct = SafeOrbitAccountClient::new(&w.env, &w.account);
    let r1 = acct.get_context_rule(&RULE_DAILY);
    assert_eq!(
        r1.policies,
        vec![
            &w.env,
            w.freeze.clone(),
            w.allowlist.clone(),
            w.timelock.clone(),
            w.spending.clone()
        ]
    );
    let r2 = acct.get_context_rule(&RULE_COSIGN);
    assert_eq!(
        r2.policies,
        vec![
            &w.env,
            w.freeze.clone(),
            w.allowlist.clone(),
            w.threshold.clone()
        ]
    );
    let r3 = acct.get_context_rule(&RULE_CONTACTS);
    assert_eq!(r3.policies.len(), 1);
    assert_eq!(acct.get_context_rules_count(), 4);
}

/// The one-transaction constructor and the step-by-step setup (each step
/// authorized through Rule 0) produce the same wallet.
#[test]
fn constructor_and_incremental_setup_match() {
    let w = World::new();
    let inc = w.deploy_account_incremental();
    let a = SafeOrbitAccountClient::new(&w.env, &w.account);
    let b = SafeOrbitAccountClient::new(&w.env, &inc);
    assert_eq!(a.get_context_rules_count(), b.get_context_rules_count());
    for id in 0..4u32 {
        let (ra, rb) = (a.get_context_rule(&id), b.get_context_rule(&id));
        assert_eq!(ra.name, rb.name);
        assert_eq!(ra.context_type, rb.context_type);
        assert_eq!(ra.signers, rb.signers);
        assert_eq!(ra.policies, rb.policies);
    }
    // Guardian was added to Rule 0 last in both.
    assert_eq!(
        a.get_context_rule(&RULE_ADMIN).signers,
        vec![&w.env, w.parent.signer.clone(), w.guardian.signer.clone()]
    );
}
