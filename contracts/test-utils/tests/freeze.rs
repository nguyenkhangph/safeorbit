//! Matrix cases 1-7: EmergencyFreezePolicy.
use safeorbit_test_utils::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    Address, IntoVal, Vec,
};

fn freeze_args(w: &World, caller: &Address) -> Vec<soroban_sdk::Val> {
    args(
        &w.env,
        &[
            w.account.clone().into_val(&w.env),
            RULE_DAILY.into_val(&w.env),
            caller.clone().into_val(&w.env),
        ],
    )
}

/// Case 1: a frozen wallet cannot transfer through Rule 1 or Rule 2.
#[test]
fn c01_transfer_while_frozen_fails_on_rule1_and_rule2() {
    let w = World::new();
    w.call_as(
        &w.guardian_addr,
        &w.freeze,
        "freeze",
        freeze_args(&w, &w.guardian_addr),
    )
    .unwrap()
    .unwrap();
    let to = w.electric.clone().into_val(&w.env);
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_DAILY], &[w.transfer_ctx(to, USDC)]),
        5001,
    );
    assert_code(
        w.check_auth(
            &[&w.parent, &w.guardian],
            &[RULE_COSIGN],
            &[w.transfer_ctx(to, USDC)],
        ),
        5001,
    );
    let before = w.balance(&w.account);
    assert!(w
        .transfer(&[&w.parent], RULE_DAILY, &w.electric, USDC)
        .is_err());
    assert!(w
        .transfer(&[&w.parent, &w.guardian], RULE_COSIGN, &w.electric, USDC)
        .is_err());
    assert_eq!(w.balance(&w.account), before);
}

/// Case 2: the Parent's duress key freezes BOTH rules in one call and an
/// event is emitted.
#[test]
fn c02_duress_key_freezes_rule1_and_rule2_with_event() {
    let w = World::new();
    let res = w.call_as(
        &w.duress_addr,
        &w.freeze,
        "freeze",
        freeze_args(&w, &w.duress_addr),
    );
    let frozen: Vec<u32> = soroban_sdk::FromVal::from_val(&w.env, &res.unwrap().unwrap());
    assert_eq!(frozen, soroban_sdk::vec![&w.env, RULE_DAILY, RULE_COSIGN]);
    let events = w.env.events().all().filter_by_contract(&w.freeze);
    assert_eq!(events.events().len(), 1, "one Frozen event");
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_COSIGN));
}

/// Case 3: the Guardian can freeze.
#[test]
fn c03_guardian_freezes() {
    let w = World::new();
    assert!(w
        .call_as(
            &w.guardian_addr,
            &w.freeze,
            "freeze",
            freeze_args(&w, &w.guardian_addr)
        )
        .is_ok());
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_COSIGN));
}

/// Case 4: an unknown address cannot freeze (5003), even with its own auth.
#[test]
fn c04_unknown_address_cannot_freeze() {
    let w = World::new();
    let stranger = Address::generate(&w.env);
    assert_call_code(
        w.call_as(&stranger, &w.freeze, "freeze", freeze_args(&w, &stranger)),
        5003,
    );
    assert!(!w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
}

/// Case 4b: naming the Guardian as caller without the Guardian's signature
/// fails at `require_auth`.
#[test]
fn c04b_spoofed_caller_without_auth_fails() {
    let w = World::new();
    let stranger = Address::generate(&w.env);
    // `stranger` authorizes, but the call names the Guardian as caller.
    let res = w.call_as(
        &stranger,
        &w.freeze,
        "freeze",
        freeze_args(&w, &w.guardian_addr),
    );
    assert!(res.is_err());
    assert!(!w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
}

/// Case 5: an attacker holding the Parent's phone (duress key, or the smart
/// account itself) cannot unfreeze.
#[test]
fn c05_parent_cannot_unfreeze() {
    let w = World::new();
    w.call_as(
        &w.duress_addr,
        &w.freeze,
        "freeze",
        freeze_args(&w, &w.duress_addr),
    )
    .unwrap()
    .unwrap();
    assert_call_code(
        w.call_as(
            &w.duress_addr,
            &w.freeze,
            "unfreeze",
            freeze_args(&w, &w.duress_addr),
        ),
        5003,
    );
    // A stranger naming itself as caller is rejected too.
    let stranger = Address::generate(&w.env);
    assert_call_code(
        w.call_as(&stranger, &w.freeze, "unfreeze", freeze_args(&w, &stranger)),
        5003,
    );
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
    assert!(w.freeze_client().is_frozen(&w.account, &RULE_COSIGN));
    // The Parent's key + Rule 0 cannot reach unfreeze either (needs Guardian).
    let ctx = w.call_ctx(&w.freeze, "unfreeze", freeze_args(&w, &w.account));
    assert_code(w.check_auth(&[&w.parent], &[RULE_ADMIN], &[ctx]), 3002);
}

/// Case 6: only the Guardian unfreezes, then valid transfers resume.
#[test]
fn c06_guardian_unfreezes_and_transfers_resume() {
    let w = World::new();
    w.call_as(
        &w.duress_addr,
        &w.freeze,
        "freeze",
        freeze_args(&w, &w.duress_addr),
    )
    .unwrap()
    .unwrap();
    assert!(w
        .transfer(&[&w.parent], RULE_DAILY, &w.electric, 20 * USDC)
        .is_err());
    w.call_as(
        &w.guardian_addr,
        &w.freeze,
        "unfreeze",
        freeze_args(&w, &w.guardian_addr),
    )
    .unwrap()
    .unwrap();
    assert!(!w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
    assert!(!w.freeze_client().is_frozen(&w.account, &RULE_COSIGN));
    w.transfer(&[&w.parent], RULE_DAILY, &w.electric, 20 * USDC)
        .unwrap();
    assert_eq!(w.balance(&w.electric), 20 * USDC);
}

/// Case 7: the Parent cannot uninstall the policy directly, and missing
/// storage fails closed with NotInstalled (5002).
#[test]
fn c07_parent_cannot_uninstall_and_missing_storage_fails_closed() {
    let w = World::new();
    let e = &w.env;
    let rule = SafeOrbitAccountClient::new(e, &w.account).get_context_rule(&RULE_DAILY);
    // Direct call: only the duress key / Parent's phone authorizes, not the account.
    let res = w.call_as(
        &w.duress_addr,
        &w.freeze,
        "uninstall",
        args(e, &[rule.into_val(e), w.account.clone().into_val(e)]),
    );
    assert!(
        res.is_err(),
        "uninstall without smart-account auth must fail"
    );
    // Through the account with the Parent alone: Rule 0 needs Parent + Guardian.
    let ctx = w.call_ctx(
        &w.account,
        "remove_policy",
        args(e, &[RULE_DAILY.into_val(e), 0u32.into_val(e)]),
    );
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_ADMIN], std::slice::from_ref(&ctx)),
        3002,
    );
    // Even picking Rule 1 for that context is a context-type mismatch.
    assert_code(w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]), 3002);
    // Fail closed: an account the policy was never installed for.
    let ghost = Address::generate(e);
    assert_call_code(
        w.call_as(
            &ghost,
            &w.freeze,
            "is_frozen",
            args(e, &[ghost.clone().into_val(e), 1u32.into_val(e)]),
        ),
        5002,
    );
    assert!(!w.freeze_client().is_frozen(&w.account, &RULE_DAILY));
}
