//! Matrix cases 8-11: PayeeAllowlistPolicy.
use safeorbit_test_utils::*;
use soroban_sdk::{
    testutils::{Address as _, MuxedAddress as _},
    Address, IntoVal, MuxedAddress,
};

/// Case 8: a transfer to an address that is not a trusted contact fails.
#[test]
fn c08_unknown_payee_rejected() {
    let w = World::new();
    let scammer = Address::generate(&w.env);
    let ctx = w.transfer_ctx(scammer.clone().into_val(&w.env), 20 * USDC);
    assert_code(
        w.check_auth(&[&w.parent], &[RULE_DAILY], std::slice::from_ref(&ctx)),
        5011,
    );
    assert_code(
        w.check_auth(&[&w.parent, &w.guardian], &[RULE_COSIGN], &[ctx]),
        5011,
    );
    assert!(w
        .transfer(&[&w.parent], RULE_DAILY, &scammer, 20 * USDC)
        .is_err());
    assert_eq!(w.balance(&scammer), 0);
}

/// Case 9: any function other than `transfer` (e.g. `approve`) is rejected.
#[test]
fn c09_non_transfer_function_rejected() {
    let w = World::new();
    let e = &w.env;
    let ctx = w.call_ctx(
        &w.token,
        "approve",
        args(
            e,
            &[
                w.account.clone().into_val(e),
                w.electric.clone().into_val(e),
                (100 * USDC).into_val(e),
                5000u32.into_val(e),
            ],
        ),
    );
    assert_code(w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]), 5012);
}

/// Case 10: a muxed `M...` recipient fails closed, even when its base
/// account is a trusted, unlocked contact.
#[test]
fn c10_muxed_recipient_fails_closed() {
    let w = World::new();
    let muxed = MuxedAddress::generate(&w.env);
    let base = muxed.address();
    w.request_payee(&base).unwrap();
    w.advance(PAYEE_DELAY);
    // The base account itself is now payable...
    w.check_auth(
        &[&w.parent],
        &[RULE_DAILY],
        &[w.transfer_ctx(base.into_val(&w.env), USDC)],
    )
    .unwrap();
    // ...but the muxed form is rejected.
    let ctx = w.transfer_ctx(muxed.to_val(), USDC);
    assert_code(w.check_auth(&[&w.parent], &[RULE_DAILY], &[ctx]), 5014);
}

/// Case 11: a rule with policies accepts any subset of signers, including
/// none. With no signer at all, the first SafeOrbit policy in the chain
/// rejects; each policy also rejects on its own.
#[test]
fn c11_empty_signers_rejected() {
    let w = World::new();
    let e = &w.env;
    let ctx = w.transfer_ctx(w.electric.clone().into_val(e), USDC);
    // Rule 1 chain: EmergencyFreeze is first -> NoSigner 5004.
    assert_code(
        w.check_auth(&[], &[RULE_DAILY], std::slice::from_ref(&ctx)),
        5004,
    );
    assert_code(
        w.check_auth(&[], &[RULE_COSIGN], std::slice::from_ref(&ctx)),
        5004,
    );
    // Rule 3: FunctionGuard -> NoSigner 5032.
    let rp = w.call_ctx(
        &w.allowlist,
        "request_payee",
        args(
            e,
            &[
                w.account.clone().into_val(e),
                1u32.into_val(e),
                w.electric.clone().into_val(e),
            ],
        ),
    );
    assert_code(w.check_auth(&[], &[RULE_CONTACTS], &[rp]), 5032);
    // PayeeAllowlist on its own -> NoSigner 5013.
    let rule = SafeOrbitAccountClient::new(e, &w.account).get_context_rule(&RULE_DAILY);
    let empty: soroban_sdk::Vec<stellar_accounts::smart_account::Signer> = soroban_sdk::Vec::new(e);
    // Called directly by a contract posing as a smart account.
    let fake = Address::generate(e);
    let res = w.call_as(
        &fake,
        &w.allowlist,
        "enforce",
        args(
            e,
            &[
                ctx.clone().into_val(e),
                empty.clone().into_val(e),
                rule.clone().into_val(e),
                fake.clone().into_val(e),
            ],
        ),
    );
    assert_call_code(res, 5013);
    // NewPayeeTimelock on its own -> NoSigner 5024.
    let res = w.call_as(
        &fake,
        &w.timelock,
        "enforce",
        args(
            e,
            &[
                ctx.into_val(e),
                empty.into_val(e),
                rule.into_val(e),
                fake.clone().into_val(e),
            ],
        ),
    );
    assert_call_code(res, 5024);
}
