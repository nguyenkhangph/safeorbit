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
import { SafeOrbitError } from "./errors.js";
import type { Chain } from "./rpc.js";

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

/** Builds, simulates, assembles and submits `ops` from the fee payer. */
export async function submitFromFeePayer(
  cfg: RelayConfig,
  ops: xdr.Operation[],
  extraSigners: Keypair[] = [],
): Promise<Submitted> {
  const t0 = Date.now();
  const { server, networkPassphrase } = cfg.chain;
  const source = await server.getAccount(cfg.feePayer.publicKey());
  let builder = new TransactionBuilder(source, { fee: "1000000", networkPassphrase }).setTimeout(30);
  for (const op of ops) builder = builder.addOperation(op);
  let tx = builder.build();
  const isSoroban = ops.some((o) => o.body.type === "invokeHostFunction");
  if (isSoroban) {
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new SafeOrbitError(sim.error);
    tx = rpc.assembleTransaction(tx, sim).build();
  }
  tx.sign(cfg.feePayer, ...extraSigners);
  return submitSigned(cfg, tx, t0);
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
