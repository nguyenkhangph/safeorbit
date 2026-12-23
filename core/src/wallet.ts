/**
 * SafeOrbit wallet layout and calls. Shared by scripts/ and web/.
 */
import { Address, hash, Operation, StrKey, xdr } from "@stellar/stellar-sdk";
import { RULE } from "./config";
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
} from "./scval";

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
  if (new TextEncoder().encode("daily-spend").length > 20) throw new Error("rule name too long");
  return [
    vec([signer(w.parent)]),
    vec(walletRules(w).map((r) => rule(r.name, r.target, r.signers, r.policies.map((x) => policy(x.address, x.params))))),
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

/** One rule of the wallet: name, target contract, signers, policies in order. */
export interface RulePlan {
  name: string;
  target: string;
  signers: SignerSpec[];
  policies: Array<{ address: string; params: xdr.ScVal }>;
}

/** Rules 1..3 exactly as the constructor creates them (spec section 3). */
export function walletRules(w: WalletSpec): RulePlan[] {
  const p = w.policies;
  const freeze = freezeParams(w.guardian, w.duress);
  const allow = allowlistParams(w.guardian, w.payeeDelayLedgers, w.contacts);
  return [
    {
      name: "daily-spend",
      target: p.usdc,
      signers: [w.parent],
      policies: [
        { address: p.freeze, params: freeze },
        { address: p.allowlist, params: allow },
        { address: p.timelock, params: timelockParams(p.allowlist, w.guardian) },
        { address: p.spendingLimit, params: spendingLimitParams(w.dailyLimit, w.periodLedgers) },
      ],
    },
    {
      name: "co-sign",
      target: p.usdc,
      signers: [w.parent, w.guardianSigner],
      policies: [
        { address: p.freeze, params: freeze },
        { address: p.allowlist, params: allow },
        { address: p.threshold, params: thresholdParams(2) },
      ],
    },
    { name: "contacts", target: p.allowlist, signers: [w.parent], policies: [{ address: p.guard, params: none() }] },
  ];
}

const map1 = (key: xdr.ScVal, val: xdr.ScVal) => xdr.ScVal.scvMap([new xdr.ScMapEntry({ key, val })]);

/*
 * Fallback for Soroban fee spikes (split setup).
 *
 * OZ requires EVERY Rule 0 signer to authorize admin calls (Rule 0 has no
 * policies), so no server key can build the wallet and step away safely.
 * Instead the wallet is deployed exactly like the constructor path starts:
 * Rule 0 = [Parent]. The Parent's own device then signs each small admin call
 * (rules 1-3 and their policies, in order) and finally adds the Guardian to
 * Rule 0 LAST. The result is identical to the single-transaction constructor.
 */
export function minimalConstructorArgs(w: WalletSpec): xdr.ScVal[] {
  return [vec([signer(w.parent)]), vec([]), vec([])];
}

export function deployMinimalWalletOp(deployer: string, accountWasmHash: string, salt: Buffer, w: WalletSpec) {
  return Operation.createCustomContract({
    address: new Address(deployer),
    wasmHash: Buffer.from(accountWasmHash, "hex"),
    salt,
    constructorArgs: minimalConstructorArgs(w),
  });
}

export interface SetupStep {
  label: string;
  call: Call;
}

/** Admin calls after the minimal deploy, in order; each is signed by the Parent on Rule 0. */
export function splitSetupSteps(account: string, w: WalletSpec): SetupStep[] {
  const steps: SetupStep[] = [];
  walletRules(w).forEach((r, i) => {
    const ruleId = i + 1;
    const [first, ...rest] = r.policies;
    steps.push({
      label: `Adding safety rule ${ruleId} of 3`,
      call: {
        contract: account,
        method: "add_context_rule",
        args: [
          ruleType({ kind: "CallContract", contract: r.target }),
          xdr.ScVal.scvString(r.name),
          none(),
          vec(r.signers.map(signer)),
          first ? map1(addr(first.address), first.params) : xdr.ScVal.scvMap([]),
        ],
      },
    });
    rest.forEach((pol) =>
      steps.push({
        label: `Adding protection to rule ${ruleId}`,
        call: { contract: account, method: "add_policy", args: [u32(ruleId), addr(pol.address), pol.params] },
      }),
    );
  });
  steps.push({ label: "Adding your Guardian", call: { contract: account, method: "add_signer", args: [u32(0), signer(w.guardianSigner)] } });
  return steps;
}

export const accountViews = {
  rule: (account: string, id: number): Call => ({ contract: account, method: "get_context_rule", args: [u32(id)] }),
  rulesCount: (account: string): Call => ({ contract: account, method: "get_context_rules_count", args: [] }),
};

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
