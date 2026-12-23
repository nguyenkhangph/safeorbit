# SafeOrbit

**Your money only orbits people you trust.**

SafeOrbit is a Web2-first family smart wallet on Stellar. It protects people who are new to crypto (for example, elderly parents) from transfer scams and from being pressured into sending money. A trusted family member acts as the **Guardian**.

- Money can only go to **trusted contacts**. Unknown addresses are rejected **on-chain**.
- **New contacts cool down** before they can be paid. The Guardian can approve them with **one tap**.
- A **daily spending limit**. Larger payments need the Guardian's co-signature.
- A **Duress PIN**. Under coercion the Parent types a second PIN. The app shows a fake "Processing transaction..." screen, sends nothing, silently **freezes the wallet on-chain**, and alerts the Guardian. Only the Guardian can unfreeze.
- **Zero-Setup Invite**: the Guardian sends a link. The Parent opens it, picks two PINs, and has a wallet in about 15 seconds. No seed phrase, no XLM, no `G...`/`C...` addresses on screen, and balances in US dollars.

Built for **Stellar Hacks: Full Orbit** on OpenZeppelin Stellar Smart Account **v0.8.0** (`stellar-accounts` 0.8.0) with 4 custom on-chain policies.

**Live app (Stellar testnet): <https://safeorbit-lyart.vercel.app>**.

- **Fastest path for judges:** press **Try the Live Demo** (about 90 seconds of real testnet transactions) on the home page (`/demo`). One browser plays both Mom and her Guardian Anna and runs the 4 core scenarios as real testnet transactions: trusted send, scam blocked (`5011`), over-limit then Guardian co-sign (`3221` then Rule 2), and emergency PIN freeze (`5001`) with alert and unlock. Afterwards `/home` and `/guardian` open that same wallet (demo PINs 1234 / 9876).
- **Proof page:** `/proof` lists the 4 policy contract IDs, the demo smart account and links to the recorded transactions, all read from `deployments.json`.
- **Two-phone path:** open `/guardian`, create an invite, open the link on another phone, pick a PIN and an emergency PIN, then send money. Type the emergency PIN when sending to test the Duress PIN.

> Everything in this README that has a number came from a real run on Stellar testnet. The run itself is in [`DEPLOYMENTS.md`](DEPLOYMENTS.md). You can re-check it at any time with `pnpm verify`.

---

## Quick start (1 command)

```bash
git clone https://github.com/nguyenkhangph/safeorbit && cd safeorbit
pnpm install
pnpm demo
```

`pnpm demo` checks the testnet RPC, deploys if needed, seeds the demo cast, runs the live E2E scenarios, runs `pnpm verify`, and starts the web app on <http://localhost:3000>. Use `pnpm demo --no-web` to skip the web app, and `pnpm demo --fresh` to redeploy everything.

Requirements: Node 22.12+, pnpm 10. To rebuild the contracts you also need Rust with `wasm32v1-none` and Stellar CLI 30.0.1. Prebuilt contracts are already deployed and recorded in `deployments.json`, so `pnpm demo` works without Rust.

Optional `.env` settings are listed in [`.env.example`](.env.example). With no `.env`, a testnet fee payer is created through friendbot.

| Command | What it does |
|---|---|
| `pnpm demo` | Everything above, end to end |
| `pnpm spike` | Toolchain + RPC + checks that the OZ v0.8.0 testnet deployments exist; measures ledger time |
| `pnpm deploy` | Build + upload + deploy the 4 policies and test USDC; writes `deployments.json` and `DEPLOYMENTS.md` |
| `pnpm seed` / `pnpm setup-wallet` | Demo cast (Guardian, payees, scammer) / demo wallet in one transaction |
| `pnpm e2e` | 6 live scenarios on testnet (`--latency` adds 10 timed transfers) |
| `pnpm verify` | Re-checks every contract, wasm hash, tx hash and wallet rule against the live RPC |
| `pnpm web-smoke` | Drives a running web app through every Parent/Guardian flow on testnet |
| `pnpm test` | 38 Rust tests + 12 TypeScript tests |

---

## Live on Stellar testnet

From the run recorded in [`DEPLOYMENTS.md`](DEPLOYMENTS.md):

| Contract | ID |
|---|---|
| EmergencyFreezePolicy | [`CA6EZXB3...ABYC`](https://stellar.expert/explorer/testnet/contract/CA6EZXB3MTALYEL5SV2FIRXASBQW4QYPGKXORE7GXOTHIQ3BARX2ABYC) |
| PayeeAllowlistPolicy | [`CDMGZUCD...EAIL`](https://stellar.expert/explorer/testnet/contract/CDMGZUCD2TTSJAYZHFB7UCETHEFUA7SPAHYZK7GU3YCJWFL32ZRBEAIL) |
| NewPayeeTimelockPolicy | [`CDADS75O...4QBP`](https://stellar.expert/explorer/testnet/contract/CDADS75OIVJWETN7K2T7PMCGVEBGOZLUKL67MIRVN2NKQ76P7WHL4QBP) |
| FunctionGuardPolicy | [`CBNW4PPO...YH2Q`](https://stellar.expert/explorer/testnet/contract/CBNW4PPOVDDOKSII3RXTOWIYEX3M6X6LNWKAF6V3FAYYTMVRGB5VYH2Q) |
| Test USDC (SafeOrbit-issued, **not** Circle) | [`CDVXELV4...CHLC`](https://stellar.expert/explorer/testnet/contract/CDVXELV4EYTMWDQVYCHAEGD6FCMFLDFXH4B6HVBH43WXKWNOMUBQCHLC) |
| OZ Ed25519 verifier / spending_limit / simple_threshold | OpenZeppelin's own v0.8.0 testnet deployments (checked by `pnpm spike`) |

The `pnpm e2e` run made **18 real transactions** and produced **8 distinct on-chain rejection codes**. `pnpm verify` returned **48/48 PASS** on the live RPC.

---

## On-chain architecture

Each wallet is a `SafeOrbitAccount`. This is a thin contract over OpenZeppelin's `do_check_auth`, so all authorization is OZ code. Its constructor builds the whole wallet in **one transaction** and adds the Guardian to Rule 0 **last**:

| Rule | Scope | Signers | Policies (in enforcement order) |
|---|---|---|---|
| 0 `admin` | `Default` | Parent + Guardian | none, so **both** must sign. It can never be removed (`5039`). |
| 1 `daily-spend` | `CallContract(USDC)` | Parent | EmergencyFreeze -> PayeeAllowlist -> NewPayeeTimelock -> OZ `spending_limit` |
| 2 `co-sign` | `CallContract(USDC)` | Parent + Guardian | EmergencyFreeze -> PayeeAllowlist -> OZ `simple_threshold` (2) |
| 3 `contacts` | `CallContract(PayeeAllowlist)` | Parent | FunctionGuard (only `request_payee`) |

**Policy order is enforced.** OZ `add_context_rule` takes a `Map<Address, Val>`, and the host sorts that map by address. If you pass all policies at once, they run in address order rather than the order you wrote. SafeOrbit creates each rule with its first policy and appends the rest with `add_policy`. The `policy_order_matches_spec` test and `pnpm verify` both check the order.

### The 4 SafeOrbit policies (error codes 5000-5039)

| Policy | Enforces | Codes |
|---|---|---|
| `EmergencyFreezePolicy` | Frozen rules reject everything. The Guardian or the Parent's freeze-only duress key can freeze, and one call freezes Rules 1 and 2. **Only the Guardian can unfreeze.** If storage is missing, it fails closed. | `5001 Frozen`, `5002 NotInstalled`, `5003 Unauthorized`, `5004 NoSigner` |
| `PayeeAllowlistPolicy` | Only `transfer` is allowed, and only to an allowlisted plain `Address`. Muxed `M...` recipients are rejected even if the base account is trusted. `request_payee` must be authorized by the account itself. `remove_payee` is Guardian-only. | `5011 PayeeNotAllowed`, `5012 UnsupportedFunction`, `5013 NoSigner`, `5014 InvalidRecipient` |
| `NewPayeeTimelockPolicy` | A new payee is blocked until `unlock_ledger`, measured in ledgers and never wall-clock time. The Guardian can `fast_track` it, or `cancel` it, which removes it. A fast-track does not carry over to a payee that is removed and requested again. | `5021 PayeeCoolingDown`, `5024 NoSigner` |
| `FunctionGuardPolicy` | Rule 3 can only call `request_payee(self, ...)`. `uninstall`, `remove_payee`, or another account are rejected. | `5031 FunctionNotAllowed`, `5032 NoSigner`, `5033 WrongAccount` |

Every stateful policy keeps its storage separate for each `(smart_account, rule_id)`. It also calls `smart_account.require_auth()` in `install`, `enforce` and `uninstall`, and rejects an empty signer set, because OZ rules that have policies accept any subset of signers, including none.

---

## Test matrix (spec section 5): all 21 cases covered

`cargo test` runs **38** Rust tests in the Soroban host. Transfers are authorized with **real Ed25519 signatures over real Soroban authorization entries**, with no mocked smart-account auth. `pnpm test:core` runs **12** TypeScript tests. These include **cross-language vectors**: the TS signer produces byte-identical XDR and signatures to the Rust contract types.

| # | Case | Test |
|---|---|---|
| 1 | Transfer while frozen on Rules 1 and 2 -> `5001` | `freeze.rs::c01` |
| 2 | Duress key freezes Rules 1 and 2, event emitted | `freeze.rs::c02` |
| 3 | Guardian freezes | `freeze.rs::c03` |
| 4 | Unknown address freezes -> `5003` (+ spoofed caller) | `freeze.rs::c04`, `c04b` |
| 5 | Parent / attacker unfreezes -> `5003`, stays frozen | `freeze.rs::c05` |
| 6 | Guardian unfreezes, transfers resume | `freeze.rs::c06` |
| 7 | Parent uninstalls directly -> rejected; missing storage -> `5002` | `freeze.rs::c07` |
| 8 | Non-allowlisted payee -> `5011` | `allowlist.rs::c08` |
| 9 | `approve` under Rule 1 -> `5012` | `allowlist.rs::c09` |
| 10 | Muxed recipient fails closed (`5014`) | `allowlist.rs::c10` |
| 11 | Empty signers -> `NoSigner` (5004 first in chain; 5013 / 5024 / 5032 per policy) | `allowlist.rs::c11` |
| 12 | New payee before `unlock_ledger` -> `5021` | `timelock.rs::c12` |
| 13 | Guardian `fast_track`, then transfer succeeds | `timelock.rs::c13`, `c13b` |
| 14 | Guardian `cancel` -> payee removed -> `5011` | `timelock.rs::c14`, `c14b` |
| 15 | `ledger == unlock_ledger` allowed; one before is not | `timelock.rs::c15` |
| 16 | Cumulative transfers over the window -> `3221` | `spending.rs::c16` |
| 17 | Over-limit via Rule 2 with both succeeds; Parent alone fails | `spending.rs::c17` |
| 18 | Parent alone on Rule 0 -> `3002 UnvalidatedContext` | `downgrade.rs::c18`, `c18b` |
| 19 | Rule 3 used for `uninstall` / `remove_payee` -> `5031` | `downgrade.rs::c19` |
| 20 | Two accounts sharing every policy are fully isolated | `isolation.rs::c20` |
| 21 | Live testnet E2E: 6 scenarios, tx hashes and codes, writes `DEPLOYMENTS.md` | `scripts/e2e.ts` |

CI (`.github/workflows/ci.yml`) runs `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `stellar contract build`, the TS tests, typecheck, and `next build`.

---

## Threat model

| # | Threat | Mitigation | Enforced where | Evidence |
|---|---|---|---|---|
| T1 | A scammer convinces the Parent to pay a new address | Allowlist only; red safety light; the transfer fails on-chain | `PayeeAllowlistPolicy` | `5011` (c08, e2e #2, web smoke) |
| T2 | The scammer gets added as a "contact" | Cooling-down period plus the Guardian's approve or reject | `NewPayeeTimelockPolicy` | `5021` (c12, e2e #3) |
| T3 | Physical coercion ("send it now") | Duress PIN: fake success screen, silent on-chain freeze, Guardian alert | `EmergencyFreezePolicy` + device | `5001` (c01, e2e #5) |
| T4 | The attacker holds the unlocked phone and tries to undo the freeze | Unfreeze is Guardian-only | `EmergencyFreezePolicy` | `5003` (c05, e2e #5) |
| T5 | The client picks a weaker rule (rule downgrade) | Rule 0 needs both signers. Rule ids are bound into every signature (`AuthDigestPreimage`). Context-type mismatch is rejected. | OZ `do_check_auth` | `3002` (c18, e2e #5) |
| T6 | Rule 3 used to remove the protection | Rule 3 can only call `request_payee(self, ...)` | `FunctionGuardPolicy` | `5031` (c19, e2e #3) |
| T7 | Draining the wallet in small payments | Rolling daily limit measured in ledgers; Rule 2 needs the Guardian | OZ `spending_limit` / `simple_threshold` | `3221`, `3202` (c16, c17, e2e #6) |
| T8 | Muxed `M...` recipient bypasses the allowlist | Plain `Address` required; fails closed | `PayeeAllowlistPolicy` | `5014` (c10) |
| T9 | A rule invoked with no signers | Every SafeOrbit policy rejects an empty signer set | all policies | c11 |
| T10 | Rule 0 removed, or the Guardian removed | `remove_context_rule(0)` panics; any admin change needs Parent + Guardian | `SafeOrbitAccount` | `5039` (c18b) |
| T11 | Cross-wallet state confusion | Storage is keyed by `(smart_account, rule_id)` | all policies | c20 |
| T12 | The relayer or server is malicious | The server only prepares and relays. Keys never leave the device. A relayer cannot forge auth. It will only co-sign the exact onboarding transaction it built. | design / `api/onboard` | web smoke "tampered tx" |
| T13 | Someone edits an invite link (higher limit, swapped contacts or Guardian) | The invite lives on the server; the link only carries `<id>.<HMAC-SHA256>` (`INVITE_SIGNING_SECRET`). Edited links get `403`, reused links `409` before any PIN screen or account is created, expired links `410`. | `api/invites`, `api/wallet`, `api/onboard` | web smoke "tampered invite", "one-time" |
| T14 | A stranger reads or changes a Guardian approval | Requests are signed with the device key (Ed25519 over `METHOD|PATH|timestamp`, 5 min window). Only the wallet's Guardian receives the co-sign payload or can change a status or resolve an alert; only the Parent's key can file a request. | `lib/server/auth.ts` | web smoke "401", "no co-sign payload" |

### Fee spikes (Soroban resource fees)

Testnet resource fees occasionally spike far above normal (seen in production: the wallet transaction needed 8,821,478,461 stroops, above the 4,294,967,295 a single Stellar transaction can carry).

- `core/src/relay.ts` checks the simulated resource fee before assembling (`assertFeeFits`, 95% of uint32 max), uses a 100,000-stroop inclusion fee, retries transient RPC errors briefly, and turns any overflow into a typed `NetworkCongestedError`.
- `POST /api/wallet` keeps the fast one-transaction wallet. If it does not fit, it deploys the minimal wallet (Rule 0 = Parent only) and answers `202 mode: "split"`. The **Parent's phone** then signs 9 small setup steps through `/api/wallet/setup` (rules 1-3 with their policies in the same order, then the Guardian added to Rule 0 **last**). `finish` reads the layout back from the chain; only an exact match is saved and funded.
- Why the Parent signs: OZ requires every Rule 0 signer to approve admin calls, so no server key could build the wallet and step away without weakening Rule 0. No extra key ever exists in either path.
- If even the minimal wallet cannot fit, or a step fails, the invite is released and the API answers **HTTP 503** "Network is busy right now". The invite and demo pages show a **Try again** button (same link, same PINs). An unfinished split setup is also released automatically after 15 minutes.

**Known limits** (honest):

- **The Guardian and the Parent together are fully trusted.** With both signatures, Rule 0 can do anything. This is the intended recovery path.
- **The duress key is freeze-only.** If it leaks, the worst case is an unwanted freeze (denial of service), which the Guardian undoes.
- **A compromised Guardian device** can freeze the wallet, approve contacts and co-sign. It cannot move money alone, because Rule 2 needs the Parent too.
- **Keys in this build are browser-stored Ed25519 keys** (see Real vs Mock below).
- **Signed API requests can be replayed within their 5-minute window.** They only repeat the same idempotent action (read the payload, set the same status); money still needs fresh on-chain signatures.

---

## Real vs Mock (what judges can confirm)

| Area | Status |
|---|---|
| 4 custom policies on OZ Smart Account v0.8.0, deployed on testnet | **Real**: `pnpm verify` |
| Wallet creation in one transaction (all rules, Guardian added last) | **Real**: tx in `DEPLOYMENTS.md` |
| Fee-spike fallback (split wallet setup) | **Real** on testnet (`pnpm tsx scripts/split-setup.ts`: 10 transactions, layout read back, then a Parent payment). It triggers automatically when the one-transaction wallet would exceed the uint32 fee limit. The spike itself is simulated in tests (`SAFEORBIT_SIMULATE_FEE_SPIKE`); testnet fees were normal while we tested (deploy simulation: ~8.2M stroops). |
| Trusted transfer, scam block, cooling-down, fast-track, duress freeze, Guardian unfreeze, co-sign | **Real** testnet transactions and rejections (`pnpm e2e`, `pnpm web-smoke`) |
| OZ `spending_limit`, `simple_threshold`, Ed25519 verifier | **Real**: OpenZeppelin's v0.8.0 testnet contracts |
| USDC | **Test USDC issued by SafeOrbit** on testnet (asset code `USDC`, own issuer, in-app faucet). This was chosen to avoid depending on the Circle faucet. `pnpm deploy --usdc=circle` switches to Circle's testnet USDC. |
| Gasless | **Real.** In the recorded run, 17 wallet transactions were relayed by **OpenZeppelin Channels**. One transfer was deliberately forced through the **funded fee-payer fallback** to prove resilience (the tx labelled "via fee-payer fallback" in `DEPLOYMENTS.md`). The fallback triggers automatically on `FEE_LIMIT_EXCEEDED`, `POOL_CAPACITY`, timeout or a transport error. Wallet deployment and the test-USDC faucet are paid by the fee payer. |
| Signing keys | **Fallback path (spike decision "FALLBACK (Ed25519)")**: Parent and Guardian use Ed25519 keys stored in the browser (`localStorage`) as OZ `External` signers through the OZ Ed25519 verifier. **Passkey / FaceID (WebAuthn verifier) is not wired in yet.** The OZ WebAuthn verifier exists on testnet (`pnpm spike`), but passkey creation could not be verified in a real mobile browser in this environment. |
| Duress PIN | **Real.** PINs are stored on the device only, as salted PBKDF2 hashes. The silent freeze uses a dedicated **freeze-only Ed25519 key**, so there is **no visible FaceID prompt**. |
| Guardian alerts, approval requests, contact names | Off-chain JSON in a **private Vercel Blob** (live site) or `web/.data` (local). Each alert is accepted only after its freeze tx is confirmed on-chain. Money and safety rules never depend on this store. |
| Push notifications to the Guardian | **Not implemented.** The Guardian dashboard polls every 3 seconds. |
| Live HTTPS URL | **Real**: <https://safeorbit-lyart.vercel.app> (Vercel, auto-deployed from `main`). Verified end to end in a browser: Guardian onboarding, invite, wallet creation in 20 s, a $20 transfer, the Duress PIN freeze with a Guardian red alert, and the Guardian unfreeze. |
| Try Live Demo (`/demo`) | **Real** testnet accounts and transactions, created on demand. Both roles run in one browser for convenience; in real use they are two phones. |
| Invite links and approvals | **Real** server-side checks (HMAC-signed single-use invites, signed device requests). Invite payloads live in the same private store as alerts. |
| Usability test with non-crypto users | **Not done yet.** No results are claimed. Template below. |

---

## Usability test (non-crypto testers)

To be filled with real sessions only. Nothing here is estimated.

| Tester | Time to first wallet | Taps to send | Confusion / issue | Fix applied |
|---|---|---|---|---|
| | | | | |
| | | | | |
| | | | | |

---

## KPIs (measured, testnet)

| KPI | Target | Measured |
|---|---|---|
| Transfer latency, end to end (simulate + sign + submit + confirm) | ~5-6 s | **Via OZ Channels: P50 7.0 s, P95 12.0 s** (n = 18 wallet txs, `pnpm e2e --latency`). Fee-payer path, earlier run: P50 4.6 s, P95 5.7 s. |
| Duress freeze on-chain | < 10 s | **7.0 s** via Channels (e2e) |
| Time to first wallet (invite -> ready, via web API) | < 30 s | **14.6 s** (`pnpm web-smoke`: duress account + wallet deploy + test-USDC faucet) |
| Seed phrases / XLM needed by the family | 0 / 0 | 0 / 0 (fee payer sponsors; no seed phrase anywhere) |
| Taps to send to a trusted contact | <= 3 | Send -> contact -> amount chip -> Continue, then the 4-digit PIN |
| Direct-contract bypass block rate (no web UI) | 6/6 | **8/8 distinct codes** enforced on-chain: 5011, 5021, 5031, 5001, 5003, 3002, 3221, 3202 |
| `pnpm verify` | 100% | **48/48 PASS** |
| Tests | 21+ | **38 Rust + 12 TS**, clippy `-D warnings` clean |

Wasm sizes (release, optimized by Stellar CLI 30.0.1): account 45.7 KB, freeze 13.1 KB, allowlist 15.4 KB, timelock 13.1 KB, guard 8.8 KB.

Average fees charged on testnet (stroops; 1 XLM = 10^7 stroops):

| Transaction | Avg fee |
|---|---|
| Transfer through Rule 1 (4 policies) | 338,680 (0.034 XLM) |
| Freeze / unfreeze | 10,878 (0.001 XLM) |
| Guardian fast-track | 616,296 (0.062 XLM) |
| request_payee (first contact entry) | 3,013,255 (0.30 XLM, includes new storage rent) |
| Create wallet (constructor, all rules) | 22,924,964 (2.29 XLM, includes storage rent) |

---

## Spike results (Phase 1)

- **soroban-sdk 28 vs 30**: `stellar-accounts 0.8.0` depends on `soroban-sdk ^28`. Compiling a `Policy` impl against soroban-sdk 30 fails with E0053/E0277, because cargo resolves two incompatible copies of `Signer`, `ContextRule` and `Context`. The workspace therefore **pins soroban-sdk 28.0.0**. The contracts run unchanged on Protocol 30 testnet.
- **OZ v0.8.0 testnet deployments**: all 5 addresses from the spec exist on-chain (`WEBAUTHN_VERIFIER`, `ED25519_VERIFIER`, `SPENDING_LIMIT_POLICY`, `THRESHOLD_POLICY`, `ACCOUNT_WASM_HASH`).
- **Ledger time**: measured 5.07 s per ledger. This gives `period_ledgers = 17,048` (24 h) and a new-payee delay of 710 ledgers (~1 h).
- **SDK note**: `@stellar/stellar-sdk` 17.4.0 uses js-xdr 5 (property-style XDR access) and Protocol 30's address-bound `ADDRESS_V2` credentials. SafeOrbit signs through the SDK's `authorizeEntry` callback, so the network-correct payload is used.
- **Decision: FALLBACK (Ed25519)** for signing, as described in Real vs Mock. Custom policies are fully working on Smart Account v0.8.0.

---

## Repository layout

```
contracts/            Rust workspace (soroban-sdk 28, stellar-accounts 0.8.0)
  account/            SafeOrbitAccount (OZ do_check_auth + one-tx constructor)
  emergency-freeze/   EmergencyFreezePolicy
  payee-allowlist/    PayeeAllowlistPolicy
  new-payee-timelock/ NewPayeeTimelockPolicy
  function-guard/     FunctionGuardPolicy (stateless)
  test-utils/         Test harness + the 21-case matrix + cross-language vectors
core/                 TypeScript: ScVal encoders, smart-account signing, relay (Channels + fee-payer), errors, USD formatting
scripts/              spike, deploy, seed, setup-wallet, e2e, verify-onchain, web-smoke, demo
web/                  Next.js 16 mobile-first app (English only)
  app/invite/[token]  Zero-Setup Invite
  app/(parent)/       home, send, scan (safety light), receive, contacts
  app/(guardian)/     Guardian dashboard: alerts, approvals, freeze/unfreeze, invites
  app/approve/[id]    1-tap approval link
DEPLOYMENTS.md        Live contract ids + tx hashes (generated)
AGENTS.md             Run guide for judges and AI agents
```

Screenshots from a real headless-Chrome run against testnet are in [`docs/screenshots`](docs/screenshots).

### Design notes

- **Sticker Book (neo-brutalism).** Thick ink outlines, hard offset shadows and flat candy blocks make every tappable thing look like a sticker you press; buttons physically sink when tapped. Each money meaning owns one color: violet = balance, coral = send, lime = receive and trusted, butter = the family Guardian, red = danger.
- **Orbi, the mascot.** An original googly-eyed planet (inline SVG, no image files) that reacts to state: smiling on the balance, an angry "stop" face when a payment to a stranger is refused, asleep when the wallet is locked, celebrating after a payment. Mom reads the mood before the words.
- **Photography.** The family photos (landing, invite, portraits, approve) are AI-generated (ChatGPT image generation) and framed like stickers. They depict no real people.
- **Readable first.** Body text is Atkinson Hyperlegible (Braille Institute, designed for low-vision readers); display text is Bricolage Grotesque. Large text is on by default, tap targets are at least 56 px, focus rings are visible, motion respects `prefers-reduced-motion`. Icons are SVG, not emoji.
- **Floating dock.** Mom's screens share one black pill navigation (Home, Send, People, Receive) with the current page expanded and labeled.
- **Three.js.** The 3D orbit scene is still in the codebase (`web/components/OrbitScene.tsx`) but no longer on the pages: it clashed with the flat sticker style.

## License

MIT
