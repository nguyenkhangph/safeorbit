import { Operation, xdr } from "@stellar/stellar-sdk";
import { check, prepare } from "@safeorbit/core";
import { submitInvoke } from "@safeorbit/core/relay";
import { entryAddress } from "@safeorbit/core/auth";
import { chain, relayConfig } from "@/lib/server/env";
import { HttpError } from "@/lib/server/errorBody";
import { json } from "@/lib/server/http";
import { pendingInvite } from "@/lib/server/invites";
import { setupWallet } from "@/lib/server/walletCreate";
import type { Call } from "@safeorbit/core/wallet";
import { walletDeps } from "@/lib/server/walletDeps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const hostFunction = (c: Call): xdr.HostFunction => {
  const body = Operation.invokeContractFunction({ contract: c.contract, function: c.method, args: c.args }).body;
  if (body.type !== "invokeHostFunction") throw new Error("not a contract call");
  return body.invokeHostFunctionOp.hostFunction;
};

/** Split setup during a fee spike: the server rebuilds each step; the Parent's phone only signs. */
export async function POST(req: Request) {
  const r = await setupWallet(await req.json().catch(() => ({})), {
    ...walletDeps(),
    pendingInvite,
    prepare: async (call) => {
      const p = await prepare(chain(), call.contract, call.method, call.args);
      return { func: p.func.toXDR("base64"), auth: p.auth.map((a) => a.toXDR("base64")), latestLedger: p.latestLedger };
    },
    submitSigned: async (call, authB64) => {
      const auth = authB64.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
      if (!auth.length || auth.some((a) => entryAddress(a) !== call.contract)) {
        throw new HttpError(400, "Setup step not signed", "Only the new wallet may sign its own setup.");
      }
      const func = hostFunction(call); // the exact step, rebuilt from the invite
      await check(chain(), func, auth);
      const res = await submitInvoke(relayConfig(), func, auth);
      return { hash: res.hash };
    },
  });
  return json(r.body, r.status);
}
