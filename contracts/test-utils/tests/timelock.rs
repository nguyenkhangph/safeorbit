//! Matrix cases 12-15: NewPayeeTimelockPolicy.
use safeorbit_test_utils::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuthInvoke},
    Address, IntoVal,
};

fn payee_args(w: &World, payee: &Address) -> soroban_sdk::Vec<soroban_sdk::Val> {
    let e = &w.env;
    args(
        e,
        &[
            w.account.clone().into_val(e),
            RULE_DAILY.into_val(e),
            payee.clone().into_val(e),
        ],
    )
}

/// Case 12: a newly requested payee cannot be paid before `unlock_ledger`.
#[test]
fn c12_new_payee_cooling_down() {
    let w = World::new();
    let plumber = Address::generate(&w.env);
    let unlock = w.request_payee(&plumber).unwrap();
    assert_eq!(unlock, w.ledger() + PAYEE_DELAY);
    let ctx = w.transfer_ctx(plumber.clone().into_val(&w.env), 10 * USDC);
    assert_code(w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]), 5021);
    assert!(w
        .transfer(&[&w.parent], RULE_DAILY, &plumber, 10 * USDC)
        .is_err());
    let pending = w.timelock_client().pending(&w.account, &RULE_DAILY);
    assert_eq!(pending.len(), 1);
    assert_eq!(pending.get(0).unwrap().payee, plumber);
}

/// Case 13: Guardian 1-tap `fast_track`, then the transfer succeeds at once.
#[test]
fn c13_guardian_fast_track_then_transfer_succeeds() {
    let w = World::new();
    let plumber = Address::generate(&w.env);
    w.request_payee(&plumber).unwrap();
    w.call_as(
        &w.guardian_addr,
        &w.timelock,
        "fast_track",
        payee_args(&w, &plumber),
    )
    .unwrap()
    .unwrap();
    w.transfer(&[&w.parent], RULE_DAILY, &plumber, 10 * USDC)
        .unwrap();
    assert_eq!(w.balance(&plumber), 10 * USDC);
    assert_eq!(
        w.timelock_client().pending(&w.account, &RULE_DAILY).len(),
        0
    );
}

/// Case 13b: nobody but the Guardian can fast-track.
#[test]
fn c13b_only_guardian_can_fast_track() {
    let w = World::new();
    let plumber = Address::generate(&w.env);
    w.request_payee(&plumber).unwrap();
    assert!(w
        .call_as(
            &w.duress_addr,
            &w.timelock,
            "fast_track",
            payee_args(&w, &plumber)
        )
        .is_err());
    let stranger = Address::generate(&w.env);
    assert!(w
        .call_as(
            &stranger,
            &w.timelock,
            "fast_track",
            payee_args(&w, &plumber)
        )
        .is_err());
    assert!(w
        .transfer(&[&w.parent], RULE_DAILY, &plumber, USDC)
        .is_err());
}

/// Case 14: Guardian `cancel` removes the pending payee -> PayeeNotAllowed.
#[test]
fn c14_guardian_cancel_removes_payee() {
    let w = World::new();
    let scammer = Address::generate(&w.env);
    w.request_payee(&scammer).unwrap();
    let a = payee_args(&w, &scammer);
    let sub = [MockAuthInvoke {
        contract: &w.allowlist,
        fn_name: "remove_payee",
        args: a.clone(),
        sub_invokes: &[],
    }];
    w.call_as_nested(&w.guardian_addr, &w.timelock, "cancel", a, &sub)
        .unwrap()
        .unwrap();
    assert!(!w
        .allowlist_client()
        .is_allowed(&w.account, &RULE_DAILY, &scammer));
    assert!(!w
        .allowlist_client()
        .is_allowed(&w.account, &RULE_COSIGN, &scammer));
    w.advance(PAYEE_DELAY * 2);
    let ctx = w.transfer_ctx(scammer.clone().into_val(&w.env), USDC);
    assert_code(w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]), 5011);
}

/// Case 15: exact boundary. `ledger == unlock_ledger` is allowed,
/// `unlock_ledger - 1` is not.
#[test]
fn c15_exact_unlock_boundary() {
    let w = World::new();
    let plumber = Address::generate(&w.env);
    let unlock = w.request_payee(&plumber).unwrap();
    let ctx = w.transfer_ctx(plumber.clone().into_val(&w.env), USDC);
    w.env.ledger().with_mut(|l| l.sequence_number = unlock - 1);
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_DAILY], std::slice::from_ref(&ctx)),
        5021,
    );
    w.env.ledger().with_mut(|l| l.sequence_number = unlock);
    w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]).unwrap();
    w.transfer(&[&w.parent], RULE_DAILY, &plumber, USDC)
        .unwrap();
}

/// Cancel needs the Guardian: the duress key cannot cancel.
#[test]
fn c14b_only_guardian_can_cancel() {
    let w = World::new();
    let p = Address::generate(&w.env);
    w.request_payee(&p).unwrap();
    let a = payee_args(&w, &p);
    let sub = [MockAuthInvoke {
        contract: &w.allowlist,
        fn_name: "remove_payee",
        args: a.clone(),
        sub_invokes: &[],
    }];
    assert!(w
        .call_as_nested(&w.duress_addr, &w.timelock, "cancel", a, &sub)
        .is_err());
    assert!(w.allowlist_client().is_allowed(&w.account, &RULE_DAILY, &p));
}

/// Re-requesting a trusted contact never resets or shortens its unlock.
#[test]
fn re_request_keeps_existing_entry() {
    let w = World::new();
    let before = w
        .allowlist_client()
        .get_payee(&w.account, &RULE_DAILY, &w.electric)
        .unwrap();
    w.advance(10);
    w.request_payee(&w.electric).unwrap();
    let after = w
        .allowlist_client()
        .get_payee(&w.account, &RULE_DAILY, &w.electric)
        .unwrap();
    assert_eq!(before, after);
}

/// A fast-track does not carry over to a payee that was removed and
/// re-requested later.
#[test]
fn fast_track_does_not_survive_re_request() {
    let w = World::new();
    let p = Address::generate(&w.env);
    w.request_payee(&p).unwrap();
    w.call_as(
        &w.guardian_addr,
        &w.timelock,
        "fast_track",
        payee_args(&w, &p),
    )
    .unwrap()
    .unwrap();
    w.call_as(
        &w.guardian_addr,
        &w.allowlist,
        "remove_payee",
        payee_args(&w, &p),
    )
    .unwrap()
    .unwrap();
    w.advance(5);
    w.request_payee(&p).unwrap();
    let ctx = w.transfer_ctx(p.clone().into_val(&w.env), USDC);
    assert_code(w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]), 5021);
}
