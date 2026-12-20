/**
 * `pnpm verify`: re-checks every claim in deployments.json against the live
 * testnet RPC. Exit code 0 only if everything passes.
 */
import { Address, rpc, xdr } from "@stellar/stellar-sdk";
import { calls, makeServer, read, TESTNET, type Chain } from "@safeorbit/core";
import { bad, log, ok, requireDeployments, step } from "./lib/env.js";

let pass = 0;
let fail = 0;
const check = (cond: boolean, msg: string) => {
  if (cond) {
    pass++;
    ok(msg);
  } else {
    fail++;
    bad(msg);
  }
};

async function instanceWasm(server: rpc.Server, id: string): Promise<string | null> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const r = await server.getLedgerEntries(key);
  if (!r.entries.length) return null;
  const data = r.entries[0].val;
  if (data.type !== "contractData") return "?";
  const val = data.contractData.val;
  if (val.type !== "scvContractInstance") return "?";
  const exe = val.instance.executable;
  return exe.type === "contractExecutableWasm" ? Buffer.from(exe.wasmHash as unknown as Uint8Array).toString("hex") : "stellar-asset";
}

async function main() {
  const d = requireDeployments();
  const server = makeServer(TESTNET.rpcUrl);
  const latest = await server.getLatestLedger();
  log(`RPC ${TESTNET.rpcUrl} ledger ${latest.sequence} protocol ${latest.protocolVersion}`);

  step("Contracts exist with the recorded wasm");
  for (const k of ["freeze", "allowlist", "timelock", "guard"] as const) {
    const h = await instanceWasm(server, d.contracts[k]);
    check(h === d.wasm[k].hash, `${k} ${d.contracts[k]} wasm ${h?.slice(0, 12) ?? "MISSING"}`);
  }
  for (const k of ["ed25519Verifier", "spendingLimit", "threshold"] as const) {
    check((await instanceWasm(server, d.contracts[k])) !== null, `OZ ${k} ${d.contracts[k]}`);
  }
  check((await instanceWasm(server, d.usdc.sac)) !== null, `USDC SAC ${d.usdc.sac}`);

  step("Transactions recorded in DEPLOYMENTS.md succeeded on-chain");
  for (const t of d.txs) {
    try {
      const r = await server.getTransaction(t.hash);
      if (r.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
        check(false, `${t.label}: ${t.hash} NOT_FOUND (older than RPC retention, check the explorer)`);
      } else {
        check(r.status === rpc.Api.GetTransactionStatus.SUCCESS, `${t.label}: ${t.hash.slice(0, 12)}... ${r.status}`);
      }
    } catch (e) {
      check(false, `${t.label}: ${(e as Error).message}`);
    }
  }

  if (d.demo) {
    step("Demo wallet rules");
    const chain: Chain = { server, networkPassphrase: TESTNET.networkPassphrase, simSource: d.demo.guardian };
    const acct = d.demo.account;
    check((await instanceWasm(server, acct)) === d.wasm.account.hash, `wallet ${acct} runs SafeOrbitAccount wasm`);
    check((await read<number>(chain, acct, "get_context_rules_count")) === 4, "4 context rules");
    const rule = (i: number) => read<{ name: string; signers: unknown[]; policies: string[] }>(chain, acct, "get_context_rule", calls.rule(acct, i).args);
    const [r0, r1, r2, r3] = await Promise.all([0, 1, 2, 3].map(rule));
    check(r0.name === "admin" && r0.signers.length === 2 && r0.policies.length === 0, "Rule 0 admin: Parent + Guardian, no policies");
    check(
      r1.name === "daily-spend" &&
        JSON.stringify(r1.policies) === JSON.stringify([d.contracts.freeze, d.contracts.allowlist, d.contracts.timelock, d.contracts.spendingLimit]),
      "Rule 1 daily-spend: Freeze -> Allowlist -> Timelock -> SpendingLimit",
    );
    check(
      r2.name === "co-sign" && r2.signers.length === 2 &&
        JSON.stringify(r2.policies) === JSON.stringify([d.contracts.freeze, d.contracts.allowlist, d.contracts.threshold]),
      "Rule 2 co-sign: Freeze -> Allowlist -> Threshold, 2 signers",
    );
    check(r3.name === "contacts" && JSON.stringify(r3.policies) === JSON.stringify([d.contracts.guard]), "Rule 3 contacts: FunctionGuard");
    for (const c of d.demo.contacts) {
      check(await read<boolean>(chain, d.contracts.allowlist, "is_allowed", calls.getPayee(d.contracts.allowlist, acct, c.address).args), `trusted contact: ${c.name}`);
    }
    check(!(await read<boolean>(chain, d.contracts.allowlist, "is_allowed", calls.getPayee(d.contracts.allowlist, acct, d.demo.scammer).args)), "scammer is NOT a contact");
  }

  const total = pass + fail;
  step(`${pass}/${total} checks passed (${total ? Math.round((pass / total) * 100) : 0}% PASS)`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
