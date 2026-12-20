/**
 * Thin helpers over @stellar/stellar-sdk 17.4.0 `rpc.Server`.
 */
import {
  Account,
  BASE_FEE,
  Operation,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { SafeOrbitError } from "./errors.js";

export interface Chain {
  server: rpc.Server;
  networkPassphrase: string;
  /**
   * A funded G... account used only as the source of simulations. It never
   * signs anything a user approved.
   */
  simSource: string;
}

/**
 * The RPC's top-level error is often just `Error(Auth, InvalidAction)`; the
 * policy's own contract error is in the diagnostic events. Returns the first
 * (innermost) contract error code found there.
 */
export function codeFromEvents(events: unknown[] | undefined): number | null {
  for (const e of events ?? []) {
    const s = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    const m = s.match(/"error":\{"contract":(\d+)\}/);
    if (m) return Number(m[1]);
  }
  return null;
}

export function makeServer(rpcUrl: string): rpc.Server {
  return new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
}

async function sourceAccount(chain: Chain): Promise<Account> {
  try {
    return await chain.server.getAccount(chain.simSource);
  } catch {
    // Simulation does not check the sequence number.
    return new Account(chain.simSource, "0");
  }
}

export function invokeOp(
  contract: string,
  method: string,
  args: xdr.ScVal[],
  auth?: xdr.SorobanAuthorizationEntry[],
): xdr.Operation {
  return Operation.invokeContractFunction({ contract, function: method, args, auth });
}

export async function simulateOp(chain: Chain, op: xdr.Operation) {
  const tx = new TransactionBuilder(await sourceAccount(chain), {
    fee: BASE_FEE,
    networkPassphrase: chain.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();
  const sim = await chain.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new SafeOrbitError(sim.error, codeFromEvents(sim.events));
  return { tx, sim: sim as rpc.Api.SimulateTransactionSuccessResponse };
}

/** Read-only call; returns the native JS value. */
export async function read<T = unknown>(
  chain: Chain,
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<T> {
  const { sim } = await simulateOp(chain, invokeOp(contract, method, args));
  return (sim.result ? scValToNative(sim.result.retval) : undefined) as T;
}

/** Read-only call; returns the raw ScVal (to pass back into another call). */
export async function readRaw(chain: Chain, contract: string, method: string, args: xdr.ScVal[] = []): Promise<xdr.ScVal> {
  const { sim } = await simulateOp(chain, invokeOp(contract, method, args));
  if (!sim.result) throw new Error(`${method} returned nothing`);
  return sim.result.retval;
}

export interface Prepared {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
  latestLedger: number;
  retval?: unknown;
}

/** Recording-mode simulation: returns the host function and the unsigned
 * authorization entries that must be signed. */
export async function prepare(
  chain: Chain,
  contract: string,
  method: string,
  args: xdr.ScVal[],
): Promise<Prepared> {
  const op = invokeOp(contract, method, args);
  const { sim } = await simulateOp(chain, op);
  const func = (op.body as { invokeHostFunctionOp: xdr.InvokeHostFunctionOp }).invokeHostFunctionOp.hostFunction;
  return {
    func,
    auth: sim.result?.auth ?? [],
    latestLedger: sim.latestLedger,
    retval: sim.result ? scValToNative(sim.result.retval) : undefined,
  };
}

/** Enforcing-mode simulation with signed entries: runs `__check_auth` and
 * every policy on the live ledger. Throws SafeOrbitError with the exact
 * contract error code if anything rejects. */
export async function check(
  chain: Chain,
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const op = Operation.invokeHostFunction({ func, auth });
  return (await simulateOp(chain, op)).sim;
}

export async function latestLedger(chain: Chain): Promise<number> {
  return (await chain.server.getLatestLedger()).sequence;
}
