//! Matrix cases 16-17: OZ spending_limit (Rule 1) and co-sign (Rule 2).
use safeorbit_test_utils::*;
use soroban_sdk::IntoVal;

/// Case 16: two transfers that together exceed the daily window -> the
/// second fails with SpendingLimitExceeded (3221). The window is measured in
/// ledgers and resets after `period_ledgers`.
#[test]
fn c16_cumulative_spending_limit() {
    let w = World::new();
    w.transfer(&[&w.parent], RULE_DAILY, &w.electric, 50 * USDC)
        .unwrap();
    let ctx = w.transfer_ctx(w.electric.clone().into_val(&w.env), 40 * USDC);
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_DAILY], std::slice::from_ref(&ctx)),
        3221,
    );
    assert!(w
        .transfer(&[&w.parent], RULE_DAILY, &w.electric, 40 * USDC)
        .is_err());
    // Up to the limit is fine.
    w.transfer(&[&w.parent], RULE_DAILY, &w.electric, 30 * USDC)
        .unwrap();
    // A new window opens after period_ledgers.
    w.advance(PERIOD_LEDGERS + 1);
    w.transfer(&[&w.parent], RULE_DAILY, &w.electric, 40 * USDC)
        .unwrap();
    assert_eq!(w.balance(&w.electric), 120 * USDC);
}

/// Case 17: an over-limit transfer works through Rule 2 with Parent AND
/// Guardian; without the Guardian it fails.
#[test]
fn c17_over_limit_needs_guardian_cosign() {
    let w = World::new();
    let ctx = w.transfer_ctx(w.guardian_payee.clone().into_val(&w.env), 200 * USDC);
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_DAILY], std::slice::from_ref(&ctx)),
        3221,
    );
    // Parent alone on Rule 2 -> simple_threshold NotAllowed (3202).
    assert_code(w.check_auth(&[&w.parent], &[RULE_COSIGN], &[ctx]), 3202);
    assert!(w
        .transfer(&[&w.parent], RULE_COSIGN, &w.guardian_payee, 200 * USDC)
        .is_err());
    w.transfer(
        &[&w.parent, &w.guardian],
        RULE_COSIGN,
        &w.guardian_payee,
        200 * USDC,
    )
    .unwrap();
    assert_eq!(w.balance(&w.guardian_payee), 200 * USDC);
}

/// Co-signing does not lift the allowlist: even both signatures cannot pay
/// an unknown address.
#[test]
fn cosign_still_requires_allowlist() {
    let w = World::new();
    let stranger = <soroban_sdk::Address as soroban_sdk::testutils::Address>::generate(&w.env);
    let ctx = w.transfer_ctx(stranger.into_val(&w.env), 200 * USDC);
    assert_code(
        w.check_auth(&[&w.parent, &w.guardian], &[RULE_COSIGN], &[ctx]),
        5011,
    );
}
