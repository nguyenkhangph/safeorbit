import { OZ_TESTNET, TESTNET } from "@safeorbit/core";
import { deployments, feePayer } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** Public deployment info for the browser (no secrets). */
export async function GET() {
  try {
    const d = deployments();
    return json({
      networkPassphrase: TESTNET.networkPassphrase,
      rpcUrl: TESTNET.rpcUrl,
      contracts: d.contracts,
      usdc: d.usdc,
      periodLedgers: d.periodLedgers,
      payeeDelayLedgers: d.payeeDelayLedgers,
      ledgerSeconds: d.ledgerSeconds,
      simSource: feePayer().publicKey(),
      webauthnVerifier: OZ_TESTNET.WEBAUTHN_VERIFIER,
      demoContacts: [
        ...(d.demo?.contacts.filter((c) => !c.name.startsWith("Anna")) ?? []),
        ...((d.demo as { extraPayees?: Array<{ name: string; address: string }> } | undefined)?.extraPayees ?? []).map(({ name, address }) => ({ name, address })),
      ],
      demoScammer: d.demo?.scammer ?? null,
      channels: Boolean(process.env.CHANNELS_API_KEY),
    });
  } catch (e) {
    return errorJson(e, 503);
  }
}
