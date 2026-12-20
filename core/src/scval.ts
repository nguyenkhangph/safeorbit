/**
 * ScVal encoders for the Rust types SafeOrbit talks to.
 *
 * Soroban `#[contracttype]` structs are ScMaps keyed by field-name symbols,
 * sorted; enums are ScVecs `[Symbol(variant), ...fields]`. Host maps must be
 * sorted by key, so every map built here is sorted by the key's XDR bytes,
 * which matches the host ordering for the keys SafeOrbit uses (same-type
 * addresses; signers of equal shape). Cross-checked against Rust in
 * `src/vectors.test.ts`.
 */
import { Address, xdr, nativeToScVal } from "@stellar/stellar-sdk";

export const sym = (s: string) => xdr.ScVal.scvSymbol(s);
export const u32 = (n: number) => xdr.ScVal.scvU32(n);
export const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
export const addr = (a: string) => new Address(a).toScVal();
export const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b) as Buffer);
export const vec = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);
export const none = () => xdr.ScVal.scvVoid();

function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** A sorted ScMap from arbitrary ScVal keys. */
export function map(entries: Array<[xdr.ScVal, xdr.ScVal]>): xdr.ScVal {
  const sorted = [...entries].sort((x, y) => cmpBytes(x[0].toXDR(), y[0].toXDR()));
  return xdr.ScVal.scvMap(sorted.map(([key, val]) => new xdr.ScMapEntry({ key, val })));
}

/** A `#[contracttype]` struct. */
export function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const keys = Object.keys(fields).sort();
  return xdr.ScVal.scvMap(keys.map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k] })));
}

/** A `#[contracttype]` enum variant. */
export const variant = (name: string, ...fields: xdr.ScVal[]) => vec([sym(name), ...fields]);

// ---------------------------------------------------------------------------
// OpenZeppelin stellar-accounts 0.8.0 types
// ---------------------------------------------------------------------------

export type SignerSpec =
  | { kind: "External"; verifier: string; publicKey: Uint8Array }
  | { kind: "Delegated"; address: string };

export function signer(s: SignerSpec): xdr.ScVal {
  return s.kind === "External"
    ? variant("External", addr(s.verifier), bytes(s.publicKey))
    : variant("Delegated", addr(s.address));
}

export type RuleTypeSpec = { kind: "Default" } | { kind: "CallContract"; contract: string };

export function ruleType(t: RuleTypeSpec): xdr.ScVal {
  return t.kind === "Default" ? variant("Default") : variant("CallContract", addr(t.contract));
}

export function authDigestPreimage(account: string, signaturePayload: Uint8Array, ruleIds: number[]) {
  return struct({
    account: addr(account),
    signature_payload: xdr.ScVal.scvBytes(Buffer.from(signaturePayload) as Buffer),
    context_rule_ids: vec(ruleIds.map(u32)),
  });
}

export function authPayload(signatures: Array<[SignerSpec, Uint8Array]>, ruleIds: number[]) {
  return struct({
    signers: map(signatures.map(([s, sig]) => [signer(s), bytes(sig)])),
    context_rule_ids: vec(ruleIds.map(u32)),
  });
}

// ---------------------------------------------------------------------------
// Policy install params
// ---------------------------------------------------------------------------

export const freezeParams = (guardian: string, owner: string) =>
  struct({ guardian: addr(guardian), owner: addr(owner) });

export const allowlistParams = (guardian: string, delayLedgers: number, initialPayees: string[]) =>
  struct({
    guardian: addr(guardian),
    delay_ledgers: u32(delayLedgers),
    initial_payees: vec(initialPayees.map(addr)),
  });

export const timelockParams = (allowlist: string, guardian: string) =>
  struct({ allowlist: addr(allowlist), guardian: addr(guardian) });

export const spendingLimitParams = (limit: bigint, periodLedgers: number) =>
  struct({ spending_limit: i128(limit), period_ledgers: u32(periodLedgers) });

export const thresholdParams = (threshold: number) => struct({ threshold: u32(threshold) });

/** `Map<Address, Val>` of policies, sorted as the host requires. */
export const policiesMap = (entries: Array<[string, xdr.ScVal]>) =>
  map(entries.map(([a, v]) => [addr(a), v]));
