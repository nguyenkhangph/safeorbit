/**
 * Fee-spike fallback: when the single-transaction wallet cannot fit the uint32
 * fee limit, the split setup must run (Parent-signed, Guardian added last) and
 * be verified; if even the minimal deploy cannot fit, a typed
 * NetworkCongestedError must surface (never a raw SDK error).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";
import { isFeeOverflow, NetworkCongestedError, UINT32_MAX } from "./errors";
import { assertFeeFits, FEE_SAFETY_CAP } from "./relay";
import { deployInitial, deployWallet, verifyLayout } from "./setup";
import { splitSetupSteps, walletRules, type Call, type WalletSpec } from "./wallet";

const C = () => StrKey.encodeContract(Buffer.from(Keypair.random().rawPublicKey()));
const verifier = C();
const ext = () => ({ kind: "External" as const, verifier, publicKey: Keypair.random().rawPublicKey() });
const spec: WalletSpec = {
  parent: ext(),
  guardianSigner: ext(),
  guardian: Keypair.random().publicKey(),
  duress: Keypair.random().publicKey(),
  contacts: [Keypair.random().publicKey()],
  dailyLimit: 80_0000000n,
  periodLedgers: 17048,
  payeeDelayLedgers: 710,
  policies: { freeze: C(), allowlist: C(), timelock: C(), guard: C(), spendingLimit: C(), threshold: C(), usdc: C() },
};
const input = { deployer: Keypair.random().publicKey(), account: C(), accountWasmHash: "ab".repeat(32), salt: Buffer.alloc(32, 7), spec };

/** The SDK's real message when total fee > uint32 (seen in production). */
const SDK_OVERFLOW = () => new Error("Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 8821478461.");

/** Constructor args of the deploy op: [admin signers, rules, late admin]. */
function ctorArgs(ops: xdr.Operation[]) {
  const body = ops[0].body;
  assert.equal(body.type, "invokeHostFunction");
  const f = body.invokeHostFunctionOp.hostFunction;
  assert.equal(f.type, "hostFunctionTypeCreateContractV2");
  return f.createContractV2.constructorArgs.map((a) => scValToNative(a));
}

/** Fake on-chain reads that return the exact expected layout. */
function goodLayout(): <T>(call: Call) => Promise<T> {
  const sig = (s: typeof spec.parent) => ["External", (s as { verifier: string }).verifier, Buffer.from((s as { publicKey: Uint8Array }).publicKey)];
  const rules = walletRules(spec);
  return async <T>(call: Call) => {
    if (call.method === "get_context_rules_count") return 4 as T;
    const id = Number(scValToNative(call.args[0]));
    if (id === 0) return { name: "admin", signers: [sig(spec.parent), sig(spec.guardianSigner)], policies: [] } as T;
    const r = rules[id - 1];
    return { name: r.name, signers: r.signers.map(sig), policies: r.policies.map((p) => p.address) } as T;
  };
}

test("fee guard: typed error above the uint32 safety cap, SDK overflow text is recognised", () => {
  assert.doesNotThrow(() => assertFeeFits("100000", "8196010"));
  assert.throws(() => assertFeeFits("100000", "8821478461"), NetworkCongestedError);
  assert.ok(FEE_SAFETY_CAP < UINT32_MAX);
  assert.ok(isFeeOverflow(SDK_OVERFLOW()));
  assert.ok(isFeeOverflow(new NetworkCongestedError("x")));
  assert.ok(!isFeeOverflow(new Error("Contract not allowed")));
});

test("normal fees: the whole wallet in one transaction (no split)", async () => {
  const submitted: xdr.Operation[][] = [];
  const r = await deployInitial(input, async (ops) => (submitted.push(ops), { hash: "single" }));
  assert.equal(r.mode, "single");
  assert.equal(submitted.length, 1);
  const [admin, rules, late] = ctorArgs(submitted[0]);
  assert.equal((admin as unknown[]).length, 1);
  assert.equal((rules as unknown[]).length, 3);
  assert.equal((late as unknown[]).length, 1);
});

test("fee spike: falls back to the split setup, Parent-signed, Guardian added last, layout verified", async () => {
  const submitted: xdr.Operation[][] = [];
  let first = true;
  const admin: Call[] = [];
  const r = await deployWallet(input, {
    submit: async (ops) => {
      submitted.push(ops);
      if (first) {
        first = false;
        throw SDK_OVERFLOW();
      }
      return { hash: "minimal" };
    },
    runAdmin: async (call, i) => (admin.push(call), { hash: `step${i}` }),
    read: goodLayout(),
  });
  assert.equal(r.mode, "split");
  assert.equal(r.createTx, "minimal");
  // Minimal deploy: Rule 0 = [Parent] only, no rules, nobody added late (no extra key ever exists).
  const [a0, rules, late] = ctorArgs(submitted[1]);
  assert.equal((a0 as unknown[]).length, 1);
  assert.deepEqual(Buffer.from((a0 as unknown[][])[0][2] as Uint8Array), Buffer.from(spec.parent.kind === "External" ? spec.parent.publicKey : []));
  assert.equal((rules as unknown[]).length, 0);
  assert.equal((late as unknown[]).length, 0);
  // Every step targets the new wallet, in the constructor's order, Guardian last.
  const expected = splitSetupSteps(input.account, spec);
  assert.equal(admin.length, expected.length);
  assert.deepEqual(admin.map((c) => c.method), ["add_context_rule", "add_policy", "add_policy", "add_policy", "add_context_rule", "add_policy", "add_policy", "add_context_rule", "add_signer"]);
  assert.ok(admin.every((c) => c.contract === input.account));
  assert.equal(r.steps.length, expected.length);
});

test("fee spike everywhere: NetworkCongestedError, never a raw SDK error", async () => {
  await assert.rejects(
    deployInitial(input, async () => {
      throw SDK_OVERFLOW();
    }),
    (e: unknown) => e instanceof NetworkCongestedError,
  );
});

test("a congested setup step surfaces as NetworkCongestedError", async () => {
  let n = 0;
  await assert.rejects(
    deployWallet(input, {
      submit: async () => {
        if (n++ === 0) throw SDK_OVERFLOW();
        return { hash: "minimal" };
      },
      runAdmin: async (_c, i) => {
        if (i === 3) throw SDK_OVERFLOW();
        return { hash: `s${i}` };
      },
      read: goodLayout(),
    }),
    (e: unknown) => e instanceof NetworkCongestedError,
  );
});

test("verification refuses a wallet whose Rule 0 is not exactly [Parent, Guardian]", async () => {
  const good = goodLayout();
  const bad = async <T>(call: Call): Promise<T> => {
    const v = await good<{ signers: unknown[] }>(call);
    if (call.method === "get_context_rule" && Number(scValToNative(call.args[0])) === 0) return { ...v, signers: v.signers.slice(0, 1) } as T;
    return v as T;
  };
  await assert.rejects(verifyLayout(bad, input.account, spec), /Rule 0 signers/);
  await assert.doesNotReject(verifyLayout(good, input.account, spec));
});
