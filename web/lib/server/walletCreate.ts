/**
 * Zero-Setup Invite -> wallet, with a fee-spike fallback.
 *
 * 1. POST /api/wallet tries the whole wallet in ONE constructor transaction.
 * 2. If the network's fee would not fit (uint32 limit), it deploys the minimal
 *    wallet (Rule 0 = [Parent]) and answers `mode: "split"` with the number of
 *    setup steps. The Parent's phone signs each step (rules 1-3, then the
 *    Guardian added to Rule 0 LAST) through POST /api/wallet/setup.
 * 3. "finish" reads the on-chain layout back; only an exact match is accepted,
 *    then the wallet gets its test money and is saved.
 *
 * Any failure before the wallet is usable releases the invite, so the family
 * can retry the same link. Congestion answers HTTP 503 in plain English.
 *
 * Pure: everything external comes in through `deps` (unit-tested).
 */
import { StrKey, type xdr } from "@stellar/stellar-sdk";
import { contractIdFor, USDC_UNIT, type WalletSpec } from "@safeorbit/core";
import { deployInitial, verifyLayout } from "@safeorbit/core/setup";
import { splitSetupSteps, type Call } from "@safeorbit/core/wallet";
import { errorBody, HttpError, type ErrorBody } from "./errorBody";
import type { InviteRecord, PendingSetup, WalletRecord } from "./store";

export interface Deployments {
  contracts: { ed25519Verifier: string; freeze: string; allowlist: string; timelock: string; guard: string; spendingLimit: string; threshold: string };
  wasm: { account: { hash: string } };
  usdc: { sac: string };
  periodLedgers: number;
  payeeDelayLedgers: number;
}

export interface CreateDeps {
  liveInvite: (token: string) => Promise<InviteRecord>;
  claimInvite: (id: string) => Promise<boolean>;
  releaseInvite: (id: string) => Promise<void>;
  setPending: (id: string, p: PendingSetup) => Promise<void>;
  finalizeInvite: (id: string, wallet: string) => Promise<void>;
  addWallet: (w: WalletRecord) => Promise<void>;
  deployments: () => Deployments;
  deployer: () => string;
  networkPassphrase: string;
  submit: (ops: xdr.Operation[]) => Promise<{ hash: string }>;
  /** Best effort: gives the new wallet its test money. Returns the tx hash. */
  mint: (account: string) => Promise<string | undefined>;
  read: <T>(call: Call) => Promise<T>;
  randomSalt: () => Buffer;
  log?: (m: string) => void;
}

export type Result = { status: number; body: unknown };

export function buildSpec(d: Deployments, invite: InviteRecord, parentKey: string, duress: string): WalletSpec {
  const ext = (hex: string) => ({ kind: "External" as const, verifier: d.contracts.ed25519Verifier, publicKey: Buffer.from(hex, "hex") });
  const contacts = invite.contacts.filter((c) => StrKey.isValidEd25519PublicKey(c.address) || StrKey.isValidContract(c.address));
  return {
    parent: ext(parentKey),
    guardianSigner: ext(invite.guardianKey),
    guardian: invite.guardian,
    duress,
    contacts: [...new Set([invite.guardian, ...contacts.map((c) => c.address)])],
    dailyLimit: BigInt(Math.round(invite.dailyLimitUsd * 100)) * (USDC_UNIT / 100n),
    periodLedgers: d.periodLedgers,
    payeeDelayLedgers: d.payeeDelayLedgers,
    policies: { ...d.contracts, usdc: (d as Deployments).usdc.sac },
  };
}

function walletRecord(invite: InviteRecord, account: string, parentKey: string, parentName: string, createTx: string): WalletRecord {
  const names: Record<string, string> = { [invite.guardian]: `${invite.guardianName} (Guardian)` };
  for (const c of invite.contacts) names[c.address] = c.name;
  return {
    account,
    parentKey,
    guardian: invite.guardian,
    parentName,
    guardianName: invite.guardianName,
    guardianPhone: invite.guardianPhone,
    createdAt: new Date().toISOString(),
    createTx,
    names,
  };
}

const fail = (e: unknown): ErrorBody => errorBody(e);

/** POST /api/wallet */
export async function createWallet(body: { token?: unknown; parentKey?: unknown; duress?: unknown; parentName?: unknown }, deps: CreateDeps): Promise<Result> {
  const t0 = Date.now();
  let claimed: string | null = null;
  try {
    const invite = await deps.liveInvite(String(body.token ?? ""));
    const parentKey = String(body.parentKey ?? "");
    const duress = String(body.duress ?? "");
    if (!/^[0-9a-f]{64}$/.test(parentKey) || !StrKey.isValidEd25519PublicKey(duress)) {
      throw new HttpError(400, "Could not create the wallet", "The phone sent incomplete keys. Please try again.");
    }
    const parentName = String(body.parentName || "Mom").slice(0, 40);
    const d = deps.deployments();
    const spec = buildSpec(d, invite, parentKey, duress);
    if (!(await deps.claimInvite(invite.id))) {
      throw new HttpError(409, "Invite link already used", `This invite link has already been used. Ask ${invite.guardianName} to send a new one.`);
    }
    claimed = invite.id;
    const salt = deps.randomSalt();
    const deployer = deps.deployer();
    const account = contractIdFor(deployer, salt, deps.networkPassphrase);
    const first = await deployInitial({ deployer, account, accountWasmHash: d.wasm.account.hash, salt, spec }, deps.submit, deps.log);

    if (first.mode === "split") {
      await deps.setPending(invite.id, { account, parentKey, duress, parentName, createTx: first.createTx, startedAt: new Date().toISOString() });
      claimed = null; // the Parent's phone continues the setup; /setup releases on failure
      return {
        status: 202,
        body: { account, createTx: first.createTx, mode: "split", steps: splitSetupSteps(account, spec).map((s) => s.label), ms: Date.now() - t0 },
      };
    }
    const mintTx = await deps.mint(account).catch((e) => (deps.log?.(`mint skipped: ${(e as Error).message}`), undefined));
    await deps.addWallet(walletRecord(invite, account, parentKey, parentName, first.createTx));
    await deps.finalizeInvite(invite.id, account);
    claimed = null;
    return { status: 200, body: { account, createTx: first.createTx, mintTx, mode: "single", ms: Date.now() - t0 } };
  } catch (e) {
    if (claimed) await deps.releaseInvite(claimed); // nothing usable was created: the same link works again
    const r = fail(e);
    return { status: r.status, body: r.body };
  }
}

export interface SetupDeps extends CreateDeps {
  pendingInvite: (token: string, account: string) => Promise<InviteRecord & { pending: PendingSetup }>;
  /** Simulates one setup call; returns the host function and unsigned auth (base64). */
  prepare: (call: Call) => Promise<{ func: string; auth: string[]; latestLedger: number }>;
  /** Checks signed auth (enforcing simulation) and submits; returns the tx hash. */
  submitSigned: (call: Call, auth: string[]) => Promise<{ hash: string }>;
}

/**
 * POST /api/wallet/setup
 *   { phase: "prepare", token, account, index }      -> func + auth to sign
 *   { phase: "submit",  token, account, index, auth } -> tx hash
 *   { phase: "finish",  token, account }              -> verified wallet
 *   { phase: "abort",   token, account }              -> invite usable again
 * Steps are rebuilt here from the stored invite: the phone only adds signatures.
 */
export async function setupWallet(
  body: { phase?: unknown; token?: unknown; account?: unknown; index?: unknown; auth?: unknown },
  deps: SetupDeps,
): Promise<Result> {
  let inviteId: string | null = null;
  try {
    const token = String(body.token ?? "");
    const account = String(body.account ?? "");
    const inv = await deps.pendingInvite(token, account);
    inviteId = inv.id;
    const spec = buildSpec(deps.deployments(), inv, inv.pending.parentKey, inv.pending.duress);
    const steps = splitSetupSteps(account, spec);
    const phase = String(body.phase ?? "");
    if (phase === "abort") {
      await deps.releaseInvite(inv.id);
      return { status: 200, body: { ok: true } };
    }
    if (phase === "finish") {
      await verifyLayout(deps.read, account, spec);
      const mintTx = await deps.mint(account).catch((e) => (deps.log?.(`mint skipped: ${(e as Error).message}`), undefined));
      await deps.addWallet(walletRecord(inv, account, inv.pending.parentKey, inv.pending.parentName, inv.pending.createTx));
      await deps.finalizeInvite(inv.id, account);
      return { status: 200, body: { account, createTx: inv.pending.createTx, mintTx, mode: "split" } };
    }
    const index = Number(body.index);
    if (!Number.isInteger(index) || index < 0 || index >= steps.length) throw new HttpError(400, "Setup step not found", "Please start over.");
    if (phase === "prepare") return { status: 200, body: { ...(await deps.prepare(steps[index].call)), label: steps[index].label } };
    if (phase === "submit") {
      const auth = Array.isArray(body.auth) ? body.auth.map(String) : [];
      return { status: 200, body: await deps.submitSigned(steps[index].call, auth) };
    }
    throw new HttpError(400, "Unknown setup step", "Please start over.");
  } catch (e) {
    const r = fail(e);
    // A failed "finish" means the wallet does not match: never hand it over.
    if (inviteId && body.phase === "finish" && r.status !== 503) await deps.releaseInvite(inviteId);
    return { status: r.status, body: r.body };
  }
}
