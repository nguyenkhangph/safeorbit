/**
 * Gasless submission.
 *
 * 1. OpenZeppelin Channels (free testnet fee sponsorship): we send only the
 *    host function and the signed auth entries; Channels builds, simulates,
 *    pays and submits from a pooled channel account.
 * 2. Mandatory fallback: if Channels is not configured, times out, or returns
 *    FEE_LIMIT_EXCEEDED / POOL_CAPACITY / a transport error, a funded testnet
 *    fee-payer account submits the same function + auth itself.
 *
 * Policy rejections are NOT retried: `check()` runs first and surfaces the
 * exact contract error code.
 */
import {
  Keypair,
  Operation,
  rpc,
  TransactionBuilder,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import {
  ChannelsClient,
  PluginExecutionError,
  PluginTransportError,
} from "@openzeppelin/relayer-plugin-channels";
import { isFeeOverflow, NetworkCongestedError, SafeOrbitError, UINT32_MAX } from "./errors";
import type { Chain } from "./rpc";

export interface RelayConfig {
  chain: Chain;
  feePayer: Keypair;
  channels?: { baseUrl: string; apiKey: string };
  channelsTimeoutMs?: number;
  /** Skip Channels (used to prove the fallback path with a real tx). */
  forceFeePayer?: boolean;
  log?: (msg: string) => void;
}

export interface Submitted {
  hash: string;
  via: "channels" | "fee-payer";
  ms: number;
  ledger?: number;
  feeStroops?: string;
  returnValue?: xdr.ScVal;
  fallbackReason?: string;
}

const FALLBACK_CODES = new Set(["FEE_LIMIT_EXCEEDED", "POOL_CAPACITY", "INVALID_TIME_BOUNDS"]);

/**
 * Inclusion fee per operation (stroops). Testnet surge pricing is normally
 * 100-200; 100,000 leaves ample headroom without wasting the uint32 budget.
 */
export const BASE_FEE = "100000";

/** Refuse to assemble once the total fee would exceed 95% of uint32 max. */
export const FEE_SAFETY_CAP = (UINT32_MAX * 95n) / 100n;

/** Throws NetworkCongestedError if inclusion + resource fee will not fit. */
export function assertFeeFits(baseFee: string | number | bigint, minResourceFee: string | number | bigint) {
  const total = BigInt(baseFee) + BigInt(minResourceFee);
  if (total > FEE_SAFETY_CAP) {
    throw new NetworkCongestedError(`transaction fee ${total} stroops exceeds the safe cap ${FEE_SAFETY_CAP}`, total);
  }
  return total;
}

/** Transient RPC failures worth retrying (never policy rejections). */
export function isTransient(e: unknown): boolean {
  if (e instanceof SafeOrbitError || e instanceof NetworkCongestedError) return false;
  const msg = e instanceof Error ? e.message : String(e);
  return /TIMEOUT|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|fetch failed|socket hang up|TRY_AGAIN_LATER|\b(429|502|503|504)\b|Service Unavailable|Bad Gateway/i.test(msg);
}

/** Bounded retry with short backoff (400 ms, 1.2 s) for transient errors only. */
export async function withRetry<T>(what: string, fn: () => Promise<T>, attempts = 3, log?: (m: string) => void): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!isTransient(e) || i === attempts - 1) break;
      log?.(`${what}: transient error (${(e as Error).message?.slice(0, 80)}), retrying`);
      await new Promise((r) => setTimeout(r, 400 * 3 ** i));
    }
  }
  if (isTransient(last)) throw new NetworkCongestedError(`${what} kept failing: ${(last as Error).message?.slice(0, 120)}`);
  throw last;
}

function timeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`TIMEOUT: ${what} after ${ms}ms`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

export async function waitForTx(server: rpc.Server, hash: string, maxMs = 60_000) {
  const start = Date.now();
  for (;;) {
    const r = await server.getTransaction(hash);
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return r;
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new SafeOrbitError(`Transaction ${hash} failed on-chain: ${r.resultXdr?.toXDR("base64")}`);
    }
    if (Date.now() - start > maxMs) throw new Error(`TIMEOUT waiting for ${hash}`);
    await new Promise((res) => setTimeout(res, 1000));
  }
}

/** Submits a fully built transaction signed by the fee payer (and others). */
export async function submitSigned(cfg: RelayConfig, tx: Transaction, t0 = Date.now()): Promise<Submitted> {
  const { server } = cfg.chain;
  const sent = await server.sendTransaction(tx);
  if (sent.status === "TRY_AGAIN_LATER") throw new NetworkCongestedError("the network asked us to try again later");
  if (sent.status === "ERROR") {
    throw new SafeOrbitError(`sendTransaction ERROR: ${sent.errorResult ? sent.errorResult.toXDR("base64") : "unknown"}`);
  }
  const done = await waitForTx(server, sent.hash);
  return {
    hash: sent.hash,
    via: "fee-payer",
    ms: Date.now() - t0,
    ledger: done.ledger,
    feeStroops: done.resultXdr.feeCharged.toString(),
    returnValue: done.returnValue,
  };
}

/**
 * Builds, simulates, assembles and submits `ops` from the fee payer.
 *
 * Fee-aware: the simulated resource fee plus the inclusion fee is checked
 * against the uint32 limit BEFORE assembling, and any SDK overflow is turned
 * into NetworkCongestedError, so callers can split the work or ask the user to
 * retry. Simulation and "try again later" are retried briefly; a transaction
 * that reached the network is never re-sent blindly.
 */
export async function submitFromFeePayer(
  cfg: RelayConfig,
  ops: xdr.Operation[],
  extraSigners: Keypair[] = [],
): Promise<Submitted> {
  const t0 = Date.now();
  const { server, networkPassphrase } = cfg.chain;
  const isSoroban = ops.some((o) => o.body.type === "invokeHostFunction");
  const once = async () => {
    const source = await server.getAccount(cfg.feePayer.publicKey());
    let builder = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase }).setTimeout(30);
    for (const op of ops) builder = builder.addOperation(op);
    let tx = builder.build();
    if (isSoroban) {
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new SafeOrbitError(sim.error);
      assertFeeFits(BASE_FEE, sim.minResourceFee);
      try {
        tx = rpc.assembleTransaction(tx, sim).build();
      } catch (e) {
        if (isFeeOverflow(e)) throw new NetworkCongestedError((e as Error).message);
        throw e;
      }
    }
    tx.sign(cfg.feePayer, ...extraSigners);
    return tx;
  };
  let tx: Transaction;
  try {
    tx = await withRetry("build and simulate", once, 3, cfg.log);
  } catch (e) {
    if (isFeeOverflow(e) && !(e instanceof NetworkCongestedError)) throw new NetworkCongestedError((e as Error).message);
    throw e;
  }
  try {
    return await submitSigned(cfg, tx, t0);
  } catch (e) {
    // TRY_AGAIN_LATER means the network did not accept it: one fresh attempt.
    if (e instanceof NetworkCongestedError && /try again later/.test(e.message)) {
      await new Promise((r) => setTimeout(r, 1500));
      return submitSigned(cfg, await withRetry("rebuild", once, 2, cfg.log), t0);
    }
    throw e;
  }
}

async function viaChannels(cfg: RelayConfig, func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]) {
  const t0 = Date.now();
  const client = new ChannelsClient({ baseUrl: cfg.channels!.baseUrl, apiKey: cfg.channels!.apiKey });
  const res = await timeout(
    client.submitSorobanTransaction({
      func: func.toXDR("base64"),
      auth: auth.map((a) => a.toXDR("base64")),
    }),
    cfg.channelsTimeoutMs ?? 30_000,
    "Channels",
  );
  if (!res.hash) throw new Error(`Channels returned no hash (status ${res.status})`);
  const done = await waitForTx(cfg.chain.server, res.hash);
  return {
    hash: res.hash,
    via: "channels" as const,
    ms: Date.now() - t0,
    ledger: done.ledger,
    feeStroops: done.resultXdr.feeCharged.toString(),
    returnValue: done.returnValue,
  };
}

/** Submit a contract call (function + signed auth) gaslessly. */
export async function submitInvoke(
  cfg: RelayConfig,
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
): Promise<Submitted> {
  let fallbackReason: string | undefined;
  if (cfg.channels?.apiKey && !cfg.forceFeePayer) {
    try {
      return await viaChannels(cfg, func, auth);
    } catch (e) {
      if (e instanceof PluginExecutionError) {
        const code = e.errorDetails?.code as string | undefined;
        if (!code || !FALLBACK_CODES.has(code)) {
          // A genuine rejection (e.g. SIMULATION_FAILED): the fee payer would
          // fail the same way, so report it.
          throw new SafeOrbitError(`Channels ${code ?? "error"}: ${JSON.stringify(e.errorDetails ?? e.message)}`);
        }
        fallbackReason = code;
      } else if (e instanceof PluginTransportError) {
        fallbackReason = `TRANSPORT ${e.statusCode ?? ""}`.trim();
      } else {
        fallbackReason = (e as Error).message.startsWith("TIMEOUT") ? "TIMEOUT" : (e as Error).message;
      }
      cfg.log?.(`Channels unavailable (${fallbackReason}); falling back to fee payer`);
    }
  } else {
    fallbackReason = cfg.forceFeePayer ? "FORCED" : "CHANNELS_NOT_CONFIGURED";
  }
  const res = await submitFromFeePayer(cfg, [Operation.invokeHostFunction({ func, auth })]);
  return { ...res, fallbackReason };
}
