import { randomBytes } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import {
  contractIdFor,
  decodeInvite,
  deployWalletOp,
  TESTNET,
  USDC_UNIT,
  type WalletSpec,
} from "@safeorbit/core";
import { runCall } from "@safeorbit/core/flow";
import { submitFromFeePayer } from "@safeorbit/core/relay";
import { addr, i128 } from "@safeorbit/core/scval";
import { chain, deployments, feePayer, issuer, relayConfig } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const STARTING_USD = 450n;

/**
 * Zero-Setup Invite: creates the Parent's wallet in ONE transaction from the
 * Guardian's public invite parameters + the Parent's new public key.
 * The fee payer pays; nobody needs XLM or a seed phrase.
 */
export async function POST(req: Request) {
  const t0 = Date.now();
  try {
    const { token, parentKey, duress, parentName } = await req.json();
    const invite = decodeInvite(token);
    if (await store.inviteUsed(invite.id)) throw new Error("This invite link was already used.");
    if (!/^[0-9a-f]{64}$/.test(parentKey) || !StrKey.isValidEd25519PublicKey(duress)) throw new Error("bad keys");
    const d = deployments();
    const ext = (hex: string) => ({ kind: "External" as const, verifier: d.contracts.ed25519Verifier, publicKey: Buffer.from(hex, "hex") });
    const contacts = invite.contacts.filter((c) => StrKey.isValidEd25519PublicKey(c.address) || StrKey.isValidContract(c.address));
    const spec: WalletSpec = {
      parent: ext(parentKey),
      guardianSigner: ext(invite.guardianKey),
      guardian: invite.guardian,
      duress,
      contacts: [...new Set([invite.guardian, ...contacts.map((c) => c.address)])],
      dailyLimit: BigInt(Math.round(invite.dailyLimitUsd * 100)) * (USDC_UNIT / 100n),
      periodLedgers: d.periodLedgers,
      payeeDelayLedgers: d.payeeDelayLedgers,
      policies: { ...d.contracts, usdc: d.usdc.sac },
    };
    await store.markInviteUsed(invite.id);
    const fp = feePayer();
    const salt = randomBytes(32);
    const account = contractIdFor(fp.publicKey(), salt, TESTNET.networkPassphrase);
    const created = await submitFromFeePayer(relayConfig(), [deployWalletOp(fp.publicKey(), d.wasm.account.hash, salt, spec)]);

    let mintHash: string | undefined;
    const iss = issuer();
    if (d.usdc.selfIssued && iss) {
      const m = await runCall(chain(), relayConfig(), { contract: d.usdc.sac, method: "mint", args: [addr(account), i128(STARTING_USD * USDC_UNIT)] }, { classic: [iss] });
      mintHash = m.hash;
    }
    const names: Record<string, string> = { [invite.guardian]: `${invite.guardianName} (Guardian)` };
    for (const c of contacts) names[c.address] = c.name;
    await store.addWallet({
      account,
      guardian: invite.guardian,
      parentName: String(parentName || "Mom").slice(0, 40),
      guardianName: invite.guardianName,
      guardianPhone: invite.guardianPhone,
      createdAt: new Date().toISOString(),
      createTx: created.hash,
      names,
    });
    return json({ account, createTx: created.hash, mintTx: mintHash, ms: Date.now() - t0 });
  } catch (e) {
    return errorJson(e);
  }
}

