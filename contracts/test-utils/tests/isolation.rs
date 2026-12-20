//! Matrix case 20: two smart accounts sharing one deployment of every policy
//! are fully isolated by (smart_account, rule_id).
use safeorbit_test_utils::*;
use soroban_sdk::{testutils::Address as _, Address, IntoVal};

#[test]
fn c20_two_wallets_share_policies_but_not_state() {
    let a = World::new();
    let b = a.sibling();
    assert_eq!(a.freeze, b.freeze);
    assert_ne!(a.account, b.account);

    // Freeze A only.
    let e = &a.env;
    a.call_as(
        &a.guardian_addr,
        &a.freeze,
        "freeze",
        args(
            e,
            &[
                a.account.clone().into_val(e),
                RULE_DAILY.into_val(e),
                a.guardian_addr.clone().into_val(e),
            ],
        ),
    )
    .unwrap()
    .unwrap();
    assert!(a.freeze_client().is_frozen(&a.account, &RULE_DAILY));
    assert!(!b.freeze_client().is_frozen(&b.account, &RULE_DAILY));
    b.transfer(&[&b.parent], RULE_DAILY, &b.electric, 20 * USDC)
        .unwrap();

    // A's Guardian cannot unfreeze or freeze B.
    assert_call_code(
        a.call_as(
            &a.guardian_addr,
            &a.freeze,
            "freeze",
            args(
                e,
                &[
                    b.account.clone().into_val(e),
                    RULE_DAILY.into_val(e),
                    a.guardian_addr.clone().into_val(e),
                ],
            ),
        ),
        5003,
    );

    // Contacts are per wallet.
    assert!(!b
        .allowlist_client()
        .is_allowed(&b.account, &RULE_DAILY, &a.electric));
    let p = Address::generate(e);
    b.request_payee(&p).unwrap();
    assert!(b.allowlist_client().is_allowed(&b.account, &RULE_DAILY, &p));
    assert!(!a.allowlist_client().is_allowed(&a.account, &RULE_DAILY, &p));

    // B's Parent key cannot sign for A.
    let ctx = a.transfer_ctx(a.electric.clone().into_val(e), USDC);
    assert!(a.check_auth(&[&b.parent], &[RULE_DAILY], &[ctx]).is_err());

    // Spending windows are per wallet: B spends 80, then C (fresh) still can.
    b.transfer(&[&b.parent], RULE_DAILY, &b.electric, 60 * USDC)
        .unwrap();
    let c = a.sibling();
    c.transfer(&[&c.parent], RULE_DAILY, &c.electric, 80 * USDC)
        .unwrap();
}
