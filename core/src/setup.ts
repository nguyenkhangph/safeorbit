/**
 * Wallet creation that survives Soroban fee spikes.
 *
 * Primary path: the whole wallet in ONE constructor transaction (fast, ~15 s).
 * If that transaction cannot fit the uint32 fee limit, fall back to the split
 * setup (wallet.ts `splitSetupSteps`): a minimal deploy with Rule 0 = [Parent],
 * then small admin calls signed by the Parent's own key, Guardian added to
 * Rule 0 LAST. The final on-chain layout is read back and must equal the
 * single-transaction layout.
 *
 * Dependencies are injectable so the fallback can be tested without a real
 * fee spike.
 */
import type { xdr } from "@stellar/stellar-sdk";
import { isFeeOverflow, NetworkCongestedError } from "./errors";
import type { SignerSpec } from "./scval";
import {
  accountViews,
  deployMinimalWalletOp,
  deployWalletOp,
  splitSetupSteps,
  walletRules,
  type Call,
  type WalletSpec,
} from "./wallet";

export interface DeployInput {
  deployer: string;
  account: string;
  accountWasmHash: string;
  salt: Buffer;
  spec: WalletSpec;
}

export interface InitialDeploy {
  account: string;
  createTx: string;
  /** "single": the wallet is complete. "split": run splitSetupSteps, then verifyLayout. */
  mode: "single" | "split";
}

type Submit = (ops: xdr.Operation[]) => Promise<{ hash: string }>;

/** Converts any fee overflow into NetworkCongestedError; rethrows other errors as they are. */
function asCongestion(e: unknown): unknown {
  if (isFeeOverflow(e) && !(e instanceof NetworkCongestedError)) return new NetworkCongestedError((e as Error).message);
  return e;
}

/**
 * Deploys the wallet: the complete wallet in one transaction when it fits,
 * otherwise the minimal wallet (Rule 0 = [Parent]) for the split setup.
 * Throws NetworkCongestedError if even the minimal deploy cannot fit.
 */
export async function deployInitial(input: DeployInput, submit: Submit, log?: (m: string) => void): Promise<InitialDeploy> {
  const { deployer, account, accountWasmHash, salt, spec } = input;
  try {
    const r = await submit([deployWalletOp(deployer, accountWasmHash, salt, spec)]);
    return { account, createTx: r.hash, mode: "single" };
  } catch (e) {
    if (!isFeeOverflow(e)) throw e;
    log?.(`single-transaction wallet does not fit the fee limit (${(e as Error).message}); using the split setup`);
  }
  try {
    const r = await submit([deployMinimalWalletOp(deployer, accountWasmHash, salt, spec)]);
    return { account, createTx: r.hash, mode: "split" };
  } catch (e) {
    throw asCongestion(e);
  }
}

/** Runs every split-setup step with `runAdmin` (signed by the Parent on Rule 0). */
export async function runSplitSetup(
  account: string,
  spec: WalletSpec,
  runAdmin: (call: Call, index: number) => Promise<{ hash: string }>,
): Promise<Array<{ label: string; hash: string }>> {
  const out: Array<{ label: string; hash: string }> = [];
  const steps = splitSetupSteps(account, spec);
  for (let i = 0; i < steps.length; i++) {
    try {
      out.push({ label: steps[i].label, hash: (await runAdmin(steps[i].call, i)).hash });
    } catch (e) {
      throw asCongestion(e);
    }
  }
  return out;
}

const hex = (b: Uint8Array | Buffer | undefined) => (b ? Buffer.from(b).toString("hex") : "");
const signerKey = (s: unknown): string => {
  // scValToNative of an OZ Signer enum: ["External", verifier, bytes] / ["Delegated", address]
  const a = s as [string, string, Uint8Array?];
  return a[0] === "External" ? `External:${a[1]}:${hex(a[2])}` : `${a[0]}:${a[1]}`;
};
const specKey = (s: SignerSpec) => (s.kind === "External" ? `External:${s.verifier}:${hex(s.publicKey)}` : `Delegated:${s.address}`);

interface NativeRule {
  name: string;
  signers: unknown[];
  policies: string[];
}

/**
 * Reads the account's rules back and checks they match the constructor layout
 * exactly: 4 rules; Rule 0 = [Parent, Guardian] with no policies; Rules 1-3
 * with the right names, signers and policy order.
 */
export async function verifyLayout(read: <T>(call: Call) => Promise<T>, account: string, spec: WalletSpec): Promise<void> {
  const plan = walletRules(spec);
  const problems: string[] = [];
  const count = Number(await read<number | bigint>(accountViews.rulesCount(account)));
  if (count !== plan.length + 1) problems.push(`expected ${plan.length + 1} rules, found ${count}`);
  const admin = await read<NativeRule>(accountViews.rule(account, 0));
  if (admin.signers.map(signerKey).join("|") !== [spec.parent, spec.guardianSigner].map(specKey).join("|")) {
    problems.push("Rule 0 signers are not exactly [Parent, Guardian]");
  }
  if (admin.policies.length !== 0) problems.push("Rule 0 must have no policies");
  for (let i = 0; i < plan.length && count > i + 1; i++) {
    const r = await read<NativeRule>(accountViews.rule(account, i + 1));
    const p = plan[i];
    if (r.name !== p.name) problems.push(`rule ${i + 1} is "${r.name}", expected "${p.name}"`);
    if (r.signers.map(signerKey).join("|") !== p.signers.map(specKey).join("|")) problems.push(`rule ${i + 1} signers differ`);
    if (r.policies.join("|") !== p.policies.map((x) => x.address).join("|")) problems.push(`rule ${i + 1} policy order differs`);
  }
  if (problems.length) throw new Error(`Wallet setup verification failed: ${problems.join("; ")}`);
}

/** Convenience for Node callers that hold the Parent key (scripts, tests). */
export async function deployWallet(
  input: DeployInput,
  deps: {
    submit: Submit;
    runAdmin: (call: Call, index: number) => Promise<{ hash: string }>;
    read: <T>(call: Call) => Promise<T>;
    log?: (m: string) => void;
  },
): Promise<InitialDeploy & { steps: Array<{ label: string; hash: string }> }> {
  const first = await deployInitial(input, deps.submit, deps.log);
  if (first.mode === "single") return { ...first, steps: [] };
  const steps = await runSplitSetup(input.account, input.spec, deps.runAdmin);
  await verifyLayout(deps.read, input.account, input.spec);
  return { ...first, steps };
}
