/**
 * SafeOrbit wallet layout and calls. Shared by scripts/ and web/.
 */
import { Address, hash, Operation, StrKey, xdr } from "@stellar/stellar-sdk";
import { RULE } from "./config.js";
import {
  addr,
  allowlistParams,
  freezeParams,
  i128,
  none,
  ruleType,
  signer,
  spendingLimitParams,
  thresholdParams,
  timelockParams,
  u32,
  vec,
  type SignerSpec,
} from "./scval.js";

export interface PolicyAddresses {
  freeze: string;
  allowlist: string;
  timelock: string;
  guard: string;
  spendingLimit: string;
  threshold: string;
  usdc: string;
}

export interface WalletSpec {
  parent: SignerSpec;
  /** The Guardian's co-signing key (Rules 0 and 2). */
  guardianSigner: SignerSpec;
  /** The Guardian's G... identity for policy admin (freeze, fast-track). */
  guardian: string;
  /** The Parent's freeze-only duress key (EmergencyFreeze owner). */
  duress: string;
  /** Trusted contacts chosen by the Guardian (unlocked immediately). */
  contacts: string[];
  dailyLimit: bigint;
  periodLedgers: number;
  payeeDelayLedgers: number;
  policies: PolicyAddresses;
}

const str = (s: string) => xdr.ScVal.scvString(s);
const policy = (address: string, params: xdr.ScVal) => vec([addr(address), params]);
const rule = (name: string, target: string, signers: SignerSpec[], policies: xdr.ScVal[]) =>
  vec([str(name), ruleType({ kind: "CallContract", contract: target }), vec(signers.map(signer)), vec(policies)]);

/**
 * Constructor arguments for SafeOrbitAccount: the full wallet in one tx.
 * Rule order and policy order follow spec section 3; the Guardian is added
 * to Rule 0 last (`late_admin`).
 */
export function constructorArgs(w: WalletSpec): xdr.ScVal[] {
  const p = w.policies;
  if (new TextEncoder().encode("daily-spend").length > 20) throw new Error("rule name too long");
  const freeze = freezeParams(w.guardian, w.duress);
  const allow = allowlistParams(w.guardian, w.payeeDelayLedgers, w.contacts);
  return [
    vec([signer(w.parent)]),
    vec([
      rule("daily-spend", p.usdc, [w.parent], [
        policy(p.freeze, freeze),
        policy(p.allowlist, allow),
        policy(p.timelock, timelockParams(p.allowlist, w.guardian)),
        policy(p.spendingLimit, spendingLimitParams(w.dailyLimit, w.periodLedgers)),
      ]),
      rule("co-sign", p.usdc, [w.parent, w.guardianSigner], [
        policy(p.freeze, freeze),
        policy(p.allowlist, allow),
        policy(p.threshold, thresholdParams(2)),
      ]),
      rule("contacts", p.allowlist, [w.parent], [policy(p.guard, none())]),
    ]),
    vec([signer(w.guardianSigner)]),
  ];
}

/** Deterministic contract id for createCustomContract(deployer, salt). */
export function contractIdFor(deployer: string, salt: Buffer, networkPassphrase: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(networkPassphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

export function deployWalletOp(deployer: string, accountWasmHash: string, salt: Buffer, w: WalletSpec) {
  return Operation.createCustomContract({
    address: new Address(deployer),
    wasmHash: Buffer.from(accountWasmHash, "hex"),
    salt,
    constructorArgs: constructorArgs(w),
  });
}

// ---- calls ---------------------------------------------------------------

export type Call = { contract: string; method: string; args: xdr.ScVal[] };

export const calls = {
  transfer: (usdc: string, account: string, to: string, amount: bigint): Call => ({
    contract: usdc,
    method: "transfer",
    args: [addr(account), addr(to), i128(amount)],
  }),
  requestPayee: (allowlist: string, account: string, payee: string): Call => ({
    contract: allowlist,
    method: "request_payee",
    args: [addr(account), u32(RULE.DAILY), addr(payee)],
  }),
  freeze: (freeze: string, account: string, caller: string): Call => ({
    contract: freeze,
    method: "freeze",
    args: [addr(account), u32(RULE.DAILY), addr(caller)],
  }),
  unfreeze: (freeze: string, account: string, caller: string): Call => ({
    contract: freeze,
    method: "unfreeze",
    args: [addr(account), u32(RULE.DAILY), addr(caller)],
  }),
  fastTrack: (timelock: string, account: string, payee: string): Call => ({
    contract: timelock,
    method: "fast_track",
    args: [addr(account), u32(RULE.DAILY), addr(payee)],
  }),
  cancel: (timelock: string, account: string, payee: string): Call => ({
    contract: timelock,
    method: "cancel",
    args: [addr(account), u32(RULE.DAILY), addr(payee)],
  }),
  // views
  balance: (usdc: string, who: string): Call => ({ contract: usdc, method: "balance", args: [addr(who)] }),
  isFrozen: (freeze: string, account: string): Call => ({
    contract: freeze,
    method: "is_frozen",
    args: [addr(account), u32(RULE.DAILY)],
  }),
  getPayee: (allowlist: string, account: string, payee: string): Call => ({
    contract: allowlist,
    method: "get_payee",
    args: [addr(account), u32(RULE.DAILY), addr(payee)],
  }),
  listPayees: (allowlist: string, account: string): Call => ({
    contract: allowlist,
    method: "list_payees",
    args: [addr(account), u32(RULE.DAILY)],
  }),
  pending: (timelock: string, account: string): Call => ({
    contract: timelock,
    method: "pending",
    args: [addr(account), u32(RULE.DAILY)],
  }),
  rule: (account: string, id: number): Call => ({ contract: account, method: "get_context_rule", args: [u32(id)] }),
  rulesCount: (account: string): Call => ({ contract: account, method: "get_context_rules_count", args: [] }),
};

/** The green / red safety light for a scanned payee. */
export type SafetyLight =
  | { light: "green"; reason: "trusted" }
  | { light: "amber"; reason: "cooling-down"; unlockLedger: number }
  | { light: "red"; reason: "unknown" | "invalid" };

export function safetyLight(entry: { unlock_ledger: number } | null | undefined, currentLedger: number): SafetyLight {
  if (!entry) return { light: "red", reason: "unknown" };
  if (currentLedger >= entry.unlock_ledger) return { light: "green", reason: "trusted" };
  return { light: "amber", reason: "cooling-down", unlockLedger: entry.unlock_ledger };
}

export function isPlainAddress(a: string): boolean {
  return StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
}
