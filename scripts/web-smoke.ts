/**
 * `pnpm web-smoke`: drives a running web app (default http://localhost:3000)
 * through every Parent/Guardian flow against live testnet, signing exactly as
 * the browser does (keys stay in this process; the server only prepares and
 * relays). Prints a PASS/FAIL line per step.
 */
import { Keypair, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import {
  calls,
  ed25519Signer,
  entryAddress,
  RULE,
  signClassicEntry,
  signSmartAccountEntry,
  usd,
  USDC_UNIT,
  type Call,
  type SignerSpec,
} from "@safeorbit/core";
import { bad, log, ok, step } from "./lib/env.js";
import { freshPayee } from "./lib/wallet.js";
import { chainAndRelay, requireDeployments } from "./lib/env.js";

const BASE = process.env.WEB_URL ?? "http://localhost:3000";
let failures = 0;

/** Same scheme as web/lib/client/api.ts signedHeaders. */
function signed(secret: string, method: string, path: string): Record<string, string> {
  const kp = Keypair.fromSecret(secret);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = kp.sign(Buffer.from(`safeorbit|${method}|${path.split("?")[0]}|${ts}`));
  return { "x-so-key": kp.publicKey(), "x-so-ts": ts, "x-so-sig": Buffer.from(sig).toString("base64") };
}

let lastStatus = 0;
async function api<T>(path: string, body?: unknown, method?: string, signer?: string): Promise<T & { error?: { code: number; title: string } }> {
  const m = method ?? (body === undefined ? "GET" : "POST");
  const r = await fetch(BASE + path, {
    method: m,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(signer ? signed(signer, m, path) : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  lastStatus = r.status;
  return r.json();
}

interface Cfg {
  networkPassphrase: string;
  contracts: { freeze: string; allowlist: string; timelock: string; ed25519Verifier: string };
  usdc: { sac: string };
  demoContacts: Array<{ name: string; address: string }>;
  demoScammer: string;
  ledgerSeconds: number;
}

async function send(cfg: Cfg, call: Call, s: { account?: string; ruleId?: number; secrets?: string[]; classic?: string[] }) {
  const p = await api<{ func: string; auth: string[]; latestLedger: number }>("/api/prepare", {
    contract: call.contract,
    method: call.method,
    args: call.args.map((a) => a.toXDR("base64")),
  });
  if (p.error) return p as unknown as { hash?: string; error?: { code: number; title: string } };
  const signed: string[] = [];
  for (const raw of p.auth) {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(raw, "base64");
    const who = entryAddress(entry);
    if (who && who === s.account) {
      const e = await signSmartAccountEntry(entry, {
        account: who,
        ruleId: s.ruleId ?? 1,
        signers: (s.secrets ?? []).map((x) => ed25519Signer(Keypair.fromSecret(x), cfg.contracts.ed25519Verifier)),
        validUntilLedger: p.latestLedger + 60,
        networkPassphrase: cfg.networkPassphrase,
      });
      signed.push(e.toXDR("base64"));
    } else if (who) {
      const kp = (s.classic ?? []).map((x) => Keypair.fromSecret(x)).find((k) => k.publicKey() === who)!;
      signed.push((await signClassicEntry(entry, kp, p.latestLedger + 60, cfg.networkPassphrase)).toXDR("base64"));
    } else signed.push(raw);
  }
  return api<{ hash?: string; via?: string; ms?: number }>("/api/submit", { func: p.func, auth: signed });
}

const expect = (cond: boolean, msg: string) => {
  if (cond) ok(msg);
  else {
    failures++;
    bad(msg);
  }
};

async function main() {
  const cfg = await api<Cfg>("/api/config");
  log(`Web app ${BASE}, USDC ${cfg.usdc.sac}`);

  step("Guardian onboarding (sponsored account + USDC trustline)");
  const guardian = Keypair.random();
  const built = await api<{ xdr: string }>("/api/onboard", { kind: "guardian-build", publicKey: guardian.publicKey() });
  const tx = TransactionBuilder.fromXDR(built.xdr, cfg.networkPassphrase);
  tx.sign(guardian);
  const sub = await api<{ hash: string }>("/api/onboard", { kind: "guardian-submit", xdr: tx.toXDR() });
  expect(Boolean(sub.hash), `guardian account created ${sub.hash}`);
  const tampered = await api<{ ok?: boolean }>("/api/onboard", { kind: "guardian-submit", xdr: tx.toXDR().slice(0, -8) + "AAAAAAAA" });
  expect(!tampered.ok, "server refuses to co-sign a tampered onboarding tx");

  step("Zero-Setup Invite -> wallet in one tap (signed, server-stored, single use)");
  const invBody = {
    guardian: guardian.publicKey(),
    guardianKey: Buffer.from(guardian.rawPublicKey()).toString("hex"),
    guardianName: "Anna",
    guardianPhone: "+15550100",
    dailyLimitUsd: 80,
    contacts: cfg.demoContacts.filter((c) => c.name !== "Local Grocery"),
  };
  await api("/api/invites", invBody);
  expect(lastStatus === 401, `unsigned invite creation refused (HTTP ${lastStatus})`);
  await api("/api/invites", invBody, "POST", Keypair.random().secret());
  expect(lastStatus === 403, `invite signed by someone else refused (HTTP ${lastStatus})`);
  const { token } = await api<{ token: string }>("/api/invites", invBody, "POST", guardian.secret());
  expect(/^[a-f0-9]{16}\.[A-Za-z0-9_-]{22}$/.test(token), `short signed invite token (${token.length} chars)`);
  await api(`/api/invites/${token}`);
  expect(lastStatus === 200, "invite page check: valid (HTTP 200)");
  const badToken = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  await api(`/api/invites/${badToken}`);
  expect(lastStatus === 403, `tampered invite rejected (HTTP ${lastStatus})`);
  await api("/api/wallet", { token: badToken, parentKey: "00".repeat(32), duress: Keypair.random().publicKey() });
  expect(lastStatus === 403, `wallet creation with tampered invite rejected (HTTP ${lastStatus})`);
  const parent = Keypair.random();
  const duress = Keypair.random();
  const t0 = Date.now();
  await api("/api/onboard", { kind: "duress", publicKey: duress.publicKey(), token });
  const w = await api<{ account: string; createTx: string }>("/api/wallet", {
    token,
    parentKey: Buffer.from(parent.rawPublicKey()).toString("hex"),
    duress: duress.publicKey(),
    parentName: "Mom",
  });
  const tFirst = (Date.now() - t0) / 1000;
  expect(Boolean(w.account), `wallet ${w.account} created in ${tFirst.toFixed(1)}s (target < 30s)`);
  const again = await api<{ account?: string }>("/api/wallet", { token, parentKey: Buffer.from(Keypair.random().rawPublicKey()).toString("hex"), duress: duress.publicKey() });
  expect(!again.account && lastStatus === 409, `invite link is one-time (second use: HTTP ${lastStatus})`);
  const reopen = await api<{ error?: { title: string } }>(`/api/invites/${token}`);
  expect(lastStatus === 409 && reopen.error?.title === "Invite link already used", `reopened invite page says "${reopen.error?.title}" (HTTP ${lastStatus})`);
  await api("/api/onboard", { kind: "duress", publicKey: Keypair.random().publicKey(), token });
  expect(lastStatus === 409, `used invite creates no duress account (HTTP ${lastStatus})`);
  const acct = w.account;
  const view = await api<{ balance: string; contacts: unknown[]; frozen: boolean }>(`/api/wallet/${acct}`);
  expect(view.balance === (450n * USDC_UNIT).toString() && view.contacts.length === 3, `home: ${usd(view.balance)}, ${view.contacts.length} trusted contacts`);

  const P = { account: acct, ruleId: RULE.DAILY, secrets: [parent.secret()] };
  const electric = cfg.demoContacts.find((c) => c.name === "Electric Utility")!.address;

  step("Trusted transfer");
  const t1 = await send(cfg, calls.transfer(cfg.usdc.sac, acct, electric, 20n * USDC_UNIT), P);
  expect(Boolean(t1.hash), `sent $20.00 to Electric Utility ${t1.hash}`);

  step("Scam blocked (safety light + on-chain)");
  const light = await api<{ light: string }>(`/api/payee?wallet=${acct}&address=${cfg.demoScammer}`);
  expect(light.light === "red", "scammer QR shows a red light");
  const scam = await send(cfg, calls.transfer(cfg.usdc.sac, acct, cfg.demoScammer, 50n * USDC_UNIT), P);
  expect(scam.error?.code === 5011, `forced send rejected: ${scam.error?.title} (${scam.error?.code})`);

  step("New contact -> Guardian 1-tap approval");
  const { relay } = await chainAndRelay();
  const plumber = (await freshPayee(requireDeployments(), relay)).publicKey();
  const rp = await send(cfg, calls.requestPayee(cfg.contracts.allowlist, acct, plumber), { ...P, ruleId: RULE.CONTACTS });
  expect(Boolean(rp.hash), `request_payee via Rule 3 ${rp.hash}`);
  await api("/api/approvals", { wallet: acct, kind: "fast_track", payee: plumber, payeeName: "Plumber Joe" });
  expect(lastStatus === 401, `unsigned approval request refused (HTTP ${lastStatus})`);
  const appr = await api<{ id: string }>("/api/approvals", { wallet: acct, kind: "fast_track", payee: plumber, payeeName: "Plumber Joe" }, "POST", parent.secret());
  expect((await api<{ light: string }>(`/api/payee?wallet=${acct}&address=${plumber}`)).light === "amber", "new contact shows amber (cooling down)");
  const early = await send(cfg, calls.transfer(cfg.usdc.sac, acct, plumber, 15n * USDC_UNIT), P);
  expect(early.error?.code === 5021, `early send rejected (${early.error?.code})`);
  const ft = await send(cfg, calls.fastTrack(cfg.contracts.timelock, acct, plumber), { classic: [guardian.secret()] });
  expect(Boolean(ft.hash), `guardian fast_track ${ft.hash}`);
  await api(`/api/approvals/${appr.id}`, { status: "approved", txHash: ft.hash }, "PATCH");
  expect(lastStatus === 401, `unauthenticated approval PATCH refused (HTTP ${lastStatus})`);
  await api(`/api/approvals/${appr.id}`, { status: "approved", txHash: ft.hash }, "PATCH", guardian.secret());
  expect(lastStatus === 200, "Guardian-signed approval PATCH accepted");
  const paid = await send(cfg, calls.transfer(cfg.usdc.sac, acct, plumber, 15n * USDC_UNIT), P);
  expect(Boolean(paid.hash), `sent $15.00 to Plumber Joe ${paid.hash}`);

  step("Over the daily limit -> Guardian co-sign (Rule 2)");
  const over = await send(cfg, calls.transfer(cfg.usdc.sac, acct, electric, 100n * USDC_UNIT), P);
  expect(over.error?.code === 3221, `over-limit on Rule 1 rejected (${over.error?.code})`);
  // Parent signs Rule 2 alone on this device...
  const call = calls.transfer(cfg.usdc.sac, acct, electric, 100n * USDC_UNIT);
  const p = await api<{ func: string; auth: string[]; latestLedger: number }>("/api/prepare", { contract: call.contract, method: call.method, args: call.args.map((a) => a.toXDR("base64")) });
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(p.auth[0], "base64");
  const validUntil = p.latestLedger + 720;
  let parentSig = "";
  await signSmartAccountEntry(entry, {
    account: acct,
    ruleId: RULE.COSIGN,
    signers: [{ spec: ed25519Signer(parent, cfg.contracts.ed25519Verifier).spec, sign: (d) => { const s = parent.sign(Buffer.from(d)); parentSig = Buffer.from(s).toString("hex"); return s; } }],
    validUntilLedger: validUntil,
    networkPassphrase: cfg.networkPassphrase,
  });
  // ...the Guardian adds a signature on another device.
  const parentSpec: SignerSpec = { kind: "External", verifier: cfg.contracts.ed25519Verifier, publicKey: parent.rawPublicKey() };
  const both = await signSmartAccountEntry(entry, {
    account: acct,
    ruleId: RULE.COSIGN,
    signers: [ed25519Signer(guardian, cfg.contracts.ed25519Verifier)],
    existing: [[parentSpec, Buffer.from(parentSig, "hex")]],
    validUntilLedger: validUntil,
    networkPassphrase: cfg.networkPassphrase,
  });
  const cosignPayload = { func: p.func, entry: entry.toXDR("base64"), validUntil, parentSig, parentKey: Buffer.from(parent.rawPublicKey()).toString("hex") };
  const ca = await api<{ id: string; cosign?: unknown }>(
    "/api/approvals",
    { wallet: acct, kind: "cosign", payee: electric, payeeName: "Electric Utility", amount: (100n * USDC_UNIT).toString(), cosign: cosignPayload },
    "POST",
    parent.secret(),
  );
  expect(Boolean(ca.id) && ca.cosign === undefined, "co-sign request stored; response hides the payload");
  const pub = await api<{ cosign?: unknown; payeeName?: string }>(`/api/approvals/${ca.id}`);
  expect(pub.payeeName === "Electric Utility" && pub.cosign === undefined, "public approval link shows who and how much, no co-sign payload");
  const list = await api<Array<{ cosign?: unknown }>>(`/api/approvals?guardian=${guardian.publicKey()}`);
  const wv = await api<{ approvals: Array<{ cosign?: unknown }> }>(`/api/wallet/${acct}`);
  expect(list.every((x) => x.cosign === undefined) && wv.approvals.every((x) => x.cosign === undefined), "approval lists and wallet view never include the payload");
  const priv = await api<{ cosign?: unknown }>(`/api/approvals/${ca.id}`, undefined, "GET", guardian.secret());
  expect(Boolean(priv.cosign), "Guardian-signed request receives the co-sign payload");
  const cos = await api<{ hash?: string }>("/api/submit", { func: p.func, auth: [both.toXDR("base64")] });
  expect(Boolean(cos.hash), `co-signed $100.00 ${cos.hash}`);
  await api(`/api/approvals/${ca.id}`, { status: "approved", txHash: cos.hash }, "PATCH", guardian.secret());
  const after = await api<{ completed?: Array<{ txHash: string; amount: string }> }>(`/api/wallet/${acct}`);
  expect(Boolean(after.completed?.some((c) => c.txHash === cos.hash)), "Parent's wallet view lists the co-signed payment for its Sent receipt");

  step("Duress PIN: silent freeze + Guardian alert");
  const fz = await send(cfg, calls.freeze(cfg.contracts.freeze, acct, duress.publicKey()), { classic: [duress.secret()] });
  expect(Boolean(fz.hash), `duress freeze ${fz.hash}`);
  await api("/api/alerts", { wallet: acct, attemptedPayee: cfg.demoScammer, attemptedPayeeName: "Bank Security Dept.", amount: (300n * USDC_UNIT).toString(), freezeTx: fz.hash });
  const alerts = await api<Array<{ freezeTx: string }>>(`/api/alerts?guardian=${guardian.publicKey()}`);
  expect(alerts.length === 1 && alerts[0].freezeTx === fz.hash, "guardian receives red alert with the freeze tx");
  const frozenView = await api<{ frozen: boolean }>(`/api/wallet/${acct}`);
  expect(frozenView.frozen, "wallet shows locked");
  const coerced = await send(cfg, calls.transfer(cfg.usdc.sac, acct, electric, 5n * USDC_UNIT), P);
  expect(coerced.error?.code === 5001, `transfer while frozen rejected (${coerced.error?.code})`);
  const unf = await send(cfg, calls.unfreeze(cfg.contracts.freeze, acct, duress.publicKey()), { classic: [duress.secret()] });
  expect(unf.error?.code === 5003, `attacker unfreeze rejected (${unf.error?.code})`);
  const gunf = await send(cfg, calls.unfreeze(cfg.contracts.freeze, acct, guardian.publicKey()), { classic: [guardian.secret()] });
  expect(Boolean(gunf.hash), `guardian unfreeze ${gunf.hash}`);
  await api("/api/alerts", { wallet: acct }, "PATCH");
  expect(lastStatus === 401, `unauthenticated alert resolve refused (HTTP ${lastStatus})`);
  await api("/api/alerts", { wallet: acct }, "PATCH", guardian.secret());
  const cleared = await api<Array<{ acknowledged?: boolean }>>(`/api/alerts?guardian=${guardian.publicKey()}`);
  expect(cleared.every((a) => a.acknowledged), "unlocking resolves the red alert");

  step(failures ? `${failures} FAILED` : "Web smoke: all PASS");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
