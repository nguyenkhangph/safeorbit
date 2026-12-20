//! Matrix cases 18-19: rule downgrade attacks (the client picks
//! `context_rule_ids`, so every choice must be safe).
use safeorbit_test_utils::*;
use soroban_sdk::IntoVal;

/// Case 18: Rule 0 (`admin`, no policies) needs ALL its signers. The Parent
/// alone cannot use it, neither to pay a stranger nor to change rules.
#[test]
fn c18_parent_cannot_use_admin_rule_alone() {
    let w = World::new();
    let e = &w.env;
    let rule0 = SafeOrbitAccountClient::new(e, &w.account).get_context_rule(&RULE_ADMIN);
    assert_eq!(rule0.signers.len(), 2, "Guardian was added to Rule 0 last");
    let stranger = <soroban_sdk::Address as soroban_sdk::testutils::Address>::generate(e);
    let pay = w.transfer_ctx(stranger.clone().into_val(e), 500 * USDC);
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_ADMIN], std::slice::from_ref(&pay)),
        3002,
    );
    assert!(w
        .transfer(&[&w.parent], RULE_ADMIN, &stranger, 500 * USDC)
        .is_err());
    let remove = w.call_ctx(
        &w.account,
        "remove_context_rule",
        args(e, &[RULE_DAILY.into_val(e)]),
    );
    assert_code(w.check_auth(&[&w.parent], &[RULE_ADMIN], &[remove]), 3002);
    // Both signatures together do satisfy Rule 0 (recovery path).
    w.check_auth(&[&w.parent, &w.guardian], &[RULE_ADMIN], &[pay])
        .unwrap();
}

/// Case 18b: Rule 0 can never be removed, even by Parent + Guardian.
#[test]
fn c18b_admin_rule_cannot_be_removed() {
    let w = World::new();
    let e = &w.env;
    e.mock_all_auths();
    let res = SafeOrbitAccountClient::new(e, &w.account).try_remove_context_rule(&RULE_ADMIN);
    assert_eq!(res.err().unwrap().unwrap(), code(5039));
}

/// Case 19: Rule 3 (`contacts`) only allows `request_payee`; `uninstall` and
/// `remove_payee` are rejected with FunctionNotAllowed (5031).
#[test]
fn c19_contacts_rule_cannot_uninstall_or_remove_payee() {
    let w = World::new();
    let e = &w.env;
    let rule1 = SafeOrbitAccountClient::new(e, &w.account).get_context_rule(&RULE_DAILY);
    let uninstall = w.call_ctx(
        &w.allowlist,
        "uninstall",
        args(e, &[rule1.into_val(e), w.account.clone().into_val(e)]),
    );
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_CONTACTS], &[uninstall]),
        5031,
    );
    let remove = w.call_ctx(
        &w.allowlist,
        "remove_payee",
        args(
            e,
            &[
                w.account.clone().into_val(e),
                RULE_DAILY.into_val(e),
                w.guardian_payee.clone().into_val(e),
            ],
        ),
    );
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_CONTACTS], &[remove]),
        5031,
    );
    // Rule 3 cannot be pointed at another contract (context mismatch).
    let unfreeze = w.call_ctx(
        &w.freeze,
        "unfreeze",
        args(
            e,
            &[
                w.account.clone().into_val(e),
                1u32.into_val(e),
                w.account.clone().into_val(e),
            ],
        ),
    );
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_CONTACTS], &[unfreeze]),
        3002,
    );
    // request_payee for a different account is rejected too.
    let other = <soroban_sdk::Address as soroban_sdk::testutils::Address>::generate(e);
    let rp = w.call_ctx(
        &w.allowlist,
        "request_payee",
        args(
            e,
            &[
                other.into_val(e),
                1u32.into_val(e),
                w.electric.clone().into_val(e),
            ],
        ),
    );
    assert_code(w.check_auth(&[&w.parent], &[RULE_CONTACTS], &[rp]), 5033);
}

/// Rule 3 cannot be used to move money (context mismatch with USDC).
#[test]
fn contacts_rule_cannot_transfer() {
    let w = World::new();
    let ctx = w.transfer_ctx(w.electric.clone().into_val(&w.env), USDC);
    assert_code(w.check_auth(&[&w.parent], &[RULE_CONTACTS], &[ctx]), 3002);
}
