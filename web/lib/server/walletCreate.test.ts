/**
 * POST /api/wallet during Soroban fee spikes:
 *  1. single tx overflows -> split setup starts (202), invite kept for the phone;
 *  2. split also overflows -> invite released + HTTP 503 in plain English,
 *     never HTTP 500 or raw SDK text;
 *  3. the split finish only accepts an exact on-chain layout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, scValToNative, StrKey } from "@stellar/stellar-sdk";
import { NETWORK_BUSY } from "@safeorbit/core";
import { walletRules, type Call } from "@safeorbit/core/wallet";
import { errorBody } from "./errorBody";
import { buildSpec, createWallet, setupWallet, type CreateDeps, type Deployments, type SetupDeps } from "./walletCreate";
import type { InviteRecord, PendingSetup, WalletRecord } from "./store";

const C = () => StrKey.encodeContract(Buffer.from(Keypair.random().rawPublicKey()));
const D: Deployments = {
  contracts: { ed25519Verifier: C(), freeze: C(), allowlist: C(), timelock: C(), guard: C(), spendingLimit: C(), threshold: C() },
  wasm: { account: { hash: "ab".repeat(32) } },
  usdc: { sac: C() },
  periodLedgers: 17048,
  payeeDelayLedgers: 710,
};
const guardian = Keypair.random();
const parentKey = Buffer.from(Keypair.random().rawPublicKey()).toString("hex");
const duress = Keypair.random().publicKey();
const SDK_OVERFLOW = () => new Error("Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 8821478461.");

function harness(submit: CreateDeps["submit"]) {
  const invite: InviteRecord = {
    id: "0123456789abcdef",
    guardian: guardian.publicKey(),
    guardianKey: Buffer.from(guardian.rawPublicKey()).toString("hex"),
    guardianName: "Anna",
    dailyLimitUsd: 80,
    contacts: [{ name: "Electric Utility", address: Keypair.random().publicKey() }],
    createdAt: new Date().toISOString(),
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  };
  const calls = { claim: 0, release: 0, pending: [] as PendingSetup[], finalized: [] as string[], wallets: [] as WalletRecord[], minted: 0 };
  const deps: CreateDeps = {
    liveInvite: async () => invite,
    claimInvite: async () => (calls.claim++, (invite.usedAt = "now"), true),
    releaseInvite: async () => {
      calls.release++;
      delete invite.usedAt;
      delete invite.pending;
    },
    setPending: async (_id, p) => {
      calls.pending.push(p);
      invite.pending = p;
    },
    finalizeInvite: async (_id, w) => void calls.finalized.push(w),
    addWallet: async (w) => void calls.wallets.push(w),
    deployments: () => D,
    deployer: () => Keypair.random().publicKey(),
    networkPassphrase: "Test SDF Network ; September 2015",
    submit,
    mint: async () => (calls.minted++, "mint"),
    read: async () => {
      throw new Error("not used");
    },
    randomSalt: () => Buffer.alloc(32, 1),
  };
  return { invite, calls, deps };
}

const body = { token: "t", parentKey, duress, parentName: "Mom" };

test("normal fees: 200, wallet saved, invite finalized", async () => {
  const h = harness(async () => ({ hash: "single" }));
  const r = await createWallet(body, h.deps);
  assert.equal(r.status, 200);
  assert.equal((r.body as { mode: string }).mode, "single");
  assert.equal(h.calls.wallets.length, 1);
  assert.equal(h.calls.finalized.length, 1);
  assert.equal(h.calls.release, 0);
});

test("fee spike: single tx overflows -> split setup starts (202), invite kept for the phone", async () => {
  let n = 0;
  const h = harness(async () => {
    if (n++ === 0) throw SDK_OVERFLOW();
    return { hash: "minimal" };
  });
  const r = await createWallet(body, h.deps);
  assert.equal(r.status, 202);
  const b = r.body as { mode: string; steps: string[]; createTx: string };
  assert.equal(b.mode, "split");
  assert.equal(b.createTx, "minimal");
  assert.equal(b.steps.length, 9);
  assert.equal(b.steps.at(-1), "Adding your Guardian");
  assert.equal(h.calls.pending.length, 1);
  assert.equal(h.calls.release, 0);
  assert.equal(h.calls.wallets.length, 0, "not saved before the setup is verified");
});

test("fee spike everywhere: invite released + HTTP 503 with friendly English (no 500, no raw SDK text)", async () => {
  const h = harness(async () => {
    throw SDK_OVERFLOW();
  });
  const r = await createWallet(body, h.deps);
  assert.equal(r.status, 503);
  const err = (r.body as { error: { title: string; detail: string } }).error;
  assert.equal(err.title, NETWORK_BUSY.title);
  assert.equal(err.title, "Network is busy right now");
  assert.match(err.detail, /Your invite link is still valid/);
  assert.match(err.detail, /Try again/);
  const text = JSON.stringify(r.body);
  assert.doesNotMatch(text, /uint32|4294967295|8821478461|stack/i);
  assert.equal(h.calls.release, 1, "the same link works again");
  assert.equal(h.invite.usedAt, undefined);
});

test("other failures after the claim also release the invite (and are not 503)", async () => {
  const h = harness(async () => {
    throw new Error("sendTransaction ERROR: txBadSeq");
  });
  const r = await createWallet(body, h.deps);
  assert.equal(r.status, 500);
  assert.equal(h.calls.release, 1);
});

test("errorBody maps the raw SDK overflow to 503", () => {
  const r = errorBody(SDK_OVERFLOW());
  assert.equal(r.status, 503);
  assert.equal(r.body.error.title, "Network is busy right now");
});

test("split finish: exact layout -> 200 and saved; wrong layout -> refused and invite released", async () => {
  const pending: PendingSetup = { account: C(), parentKey, duress, parentName: "Mom", createTx: "minimal", startedAt: new Date().toISOString() };
  const h = harness(async () => ({ hash: "x" }));
  const inv = { ...h.invite, pending };
  const spec = buildSpec(D, inv, parentKey, duress);
  const sig = (s: typeof spec.parent) => ["External", (s as { verifier: string }).verifier, Buffer.from((s as { publicKey: Uint8Array }).publicKey)];
  const rules = walletRules(spec);
  const layout = (adminSigners: unknown[]) => async <T>(call: Call): Promise<T> => {
    if (call.method === "get_context_rules_count") return 4 as T;
    const id = Number(scValToNative(call.args[0]));
    if (id === 0) return { name: "admin", signers: adminSigners, policies: [] } as T;
    const r = rules[id - 1];
    return { name: r.name, signers: r.signers.map(sig), policies: r.policies.map((p) => p.address) } as T;
  };
  const setupDeps = (read: SetupDeps["read"]): SetupDeps => ({
    ...h.deps,
    read,
    pendingInvite: async () => inv,
    prepare: async () => ({ func: "", auth: [], latestLedger: 1 }),
    submitSigned: async () => ({ hash: "h" }),
  });
  const ok = await setupWallet({ phase: "finish", token: "t", account: pending.account }, setupDeps(layout([sig(spec.parent), sig(spec.guardianSigner)])));
  assert.equal(ok.status, 200);
  assert.equal(h.calls.wallets.length, 1);
  const bad = await setupWallet({ phase: "finish", token: "t", account: pending.account }, setupDeps(layout([sig(spec.parent)])));
  assert.equal(bad.status, 500);
  assert.equal(h.calls.release, 1);
});
