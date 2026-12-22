import { Asset, Operation, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { submitFromFeePayer, submitSigned } from "@safeorbit/core/relay";
import { chain, deployments, feePayer, relayConfig } from "@/lib/server/env";
import { HttpError } from "@/lib/server/auth";
import { errorJson, json } from "@/lib/server/http";
import { liveInvite } from "@/lib/server/invites";

export const dynamic = "force-dynamic";

const STARTING_XLM = "3";

async function exists(publicKey: string) {
  return chain().server.getAccount(publicKey).then(() => true, () => false);
}

/**
 * Creates the classic G... identities the family never sees:
 *  - kind "duress": the Parent's freeze-only key (no trustline needed),
 *  - kind "guardian-build" / "guardian-submit": the Guardian's identity, with
 *    a USDC trustline so the Guardian can also be a payee. The Guardian's
 *    browser signs only the changeTrust; the fee payer pays everything.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const fp = feePayer();
    if (body.kind === "duress") {
      // Only for a live, unused invite: a reused link never creates accounts.
      await liveInvite(String(body.token ?? ""));
      if (!StrKey.isValidEd25519PublicKey(body.publicKey)) throw new HttpError(400, "Could not create the wallet", "Bad key.");
      if (await exists(body.publicKey)) return json({ ok: true, existed: true });
      const r = await submitFromFeePayer(relayConfig(), [Operation.createAccount({ destination: body.publicKey, startingBalance: STARTING_XLM })]);
      return json({ ok: true, hash: r.hash });
    }
    const d = deployments();
    const usdc = new Asset(d.usdc.code, d.usdc.issuer);
    if (body.kind === "guardian-build") {
      if (!StrKey.isValidEd25519PublicKey(body.publicKey)) throw new Error("bad key");
      if (await exists(body.publicKey)) return json({ ok: true, existed: true });
      const src = await chain().server.getAccount(fp.publicKey());
      const tx = new TransactionBuilder(src, { fee: "100000", networkPassphrase: chain().networkPassphrase })
        .addOperation(Operation.createAccount({ destination: body.publicKey, startingBalance: STARTING_XLM }))
        .addOperation(Operation.changeTrust({ asset: usdc, source: body.publicKey }))
        .setTimeout(120)
        .build();
      return json({ xdr: tx.toXDR() });
    }
    if (body.kind === "guardian-submit") {
      const tx = TransactionBuilder.fromXDR(body.xdr, chain().networkPassphrase);
      if ("innerTransaction" in tx) throw new Error("unexpected fee bump");
      // Only ever co-sign exactly what guardian-build produced.
      const ops = tx.operations;
      const okShape =
        tx.source === fp.publicKey() &&
        ops.length === 2 &&
        ops[0].type === "createAccount" &&
        ops[0].startingBalance === "3.0000000" &&
        ops[1].type === "changeTrust" &&
        ops[1].source === ops[0].destination;
      if (!okShape) throw new Error("Refusing to sign an unexpected transaction.");
      tx.sign(fp);
      const r = await submitSigned(relayConfig(), tx);
      return json({ ok: true, hash: r.hash });
    }
    throw new Error("unknown kind");
  } catch (e) {
    return errorJson(e);
  }
}

