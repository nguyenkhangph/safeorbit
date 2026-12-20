import { test } from "node:test";
import assert from "node:assert/strict";
import { usd, parseUsd, receiptLine } from "./format.js";
import { contractErrorCode, SafeOrbitError } from "./errors.js";
import { encodeInvite, decodeInvite, type Invite } from "./invite.js";
import { makePinRecord, checkPin } from "./pin.js";
import { safetyLight, ledgersFor } from "./index.js";

test("USD formatting", () => {
  assert.equal(usd(200_000_000n), "$20.00");
  assert.equal(usd(4_500_000_000n), "$450.00");
  assert.equal(usd(12_500_000_000_000n), "$1,250,000.00");
  assert.equal(usd(5n), "$0.00");
  assert.equal(parseUsd("$20.50"), 205_000_000n);
  assert.equal(parseUsd("80"), 800_000_000n);
  assert.throws(() => parseUsd("20.555"));
  assert.throws(() => parseUsd("-5"));
  const line = receiptLine("sent", 200_000_000n, "Electric Utility", new Date(2026, 11, 20, 19, 5));
  assert.equal(line, "Sent $20.00 to Electric Utility at 7:05 PM");
});

test("contract error codes are parsed from RPC errors", () => {
  const raw = "HostError: Error(Auth, InvalidAction)\n... Error(Contract, #5011) ...";
  assert.equal(contractErrorCode(raw), 5011);
  const e = new SafeOrbitError(raw);
  assert.equal(e.code, 5011);
  assert.match(e.message, /Not a trusted contact \(PayeeNotAllowed 5011\)/);
  assert.equal(contractErrorCode("Error(Contract, #3221)"), 3221);
  assert.equal(contractErrorCode("timeout"), null);
});

test("invite links carry public data only and expire", () => {
  const inv: Invite = {
    v: 1,
    id: "abc",
    guardianName: "Anna",
    guardian: "GACAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAJJHP",
    guardianKey: "00".repeat(32),
    dailyLimitUsd: 80,
    contacts: [{ name: "Electric Utility", address: "GACAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAJJHP" }],
    expiresAt: 2_000_000_000,
  };
  const token = encodeInvite(inv);
  assert.doesNotMatch(token, /[+/=]/, "URL-safe");
  assert.deepEqual(decodeInvite(token, 1_000), inv);
  assert.throws(() => decodeInvite(token, 2_000_000_001), /expired/);
  assert.throws(() => decodeInvite("nonsense"), /not valid/);
  assert.doesNotMatch(JSON.stringify(inv), /secret|seed|S[A-Z2-7]{55}/);
});

test("Duress PIN is distinguished locally, never equal to the normal PIN", async () => {
  const rec = await makePinRecord("1234", "9876");
  assert.equal(await checkPin(rec, "1234"), "normal");
  assert.equal(await checkPin(rec, "9876"), "duress");
  assert.equal(await checkPin(rec, "0000"), "wrong");
  assert.doesNotMatch(JSON.stringify(rec), /1234|9876/);
  await assert.rejects(makePinRecord("1111", "1111"));
});

test("safety light and ledger math", () => {
  assert.deepEqual(safetyLight(null, 100), { light: "red", reason: "unknown" });
  assert.equal(safetyLight({ unlock_ledger: 100 }, 100).light, "green");
  assert.equal(safetyLight({ unlock_ledger: 101 }, 100).light, "amber");
  assert.equal(ledgersFor(86_400, 5), 17_280);
  assert.equal(ledgersFor(3_600, 6), 600);
});
