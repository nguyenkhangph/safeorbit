# AGENTS.md - SafeOrbit run guide (judges and AI agents)

SafeOrbit is 100% English: code, UI, docs. Never invent tx hashes, contract
ids or test results. Everything claimed must be reproducible with the commands
below.

## One command

```bash
pnpm install
pnpm demo            # deploy-if-needed -> seed -> live e2e -> verify -> web on :3000
pnpm demo --no-web   # same, without starting the web app
```

## Check the claims

| Claim | Command | Expected |
|---|---|---|
| Contracts and txs in DEPLOYMENTS.md exist on testnet | `pnpm verify` | `N/N checks passed (100% PASS)`, exit 0 |
| 21-case test matrix + extras | `pnpm test:contracts` | all `test result: ok` |
| clippy clean | `pnpm lint:contracts` | no warnings |
| TS signer == Rust types, fee-spike fallback | `pnpm test:core` | `# fail 0` |
| `POST /api/wallet` fee spike: split (202), busy (503 + invite released) | `pnpm test:web` | `# fail 0` |
| Split wallet setup works on testnet | `pnpm tsx scripts/split-setup.ts` | `wallet created in split mode ... layout verified`, then a Parent payment |
| Live scenarios (no UI) | `pnpm e2e` | 6 scenarios, tx hashes, codes 5011 5021 5031 5001 5003 3002 3221 3202 |
| Web flows + API security (signed invites, 409 reuse, 403 tampered, guarded approvals) | `pnpm dev` then `pnpm web-smoke` | `Web smoke: all PASS` |

## Map

- `contracts/` Rust (soroban-sdk 28 pinned; see README "Spike results").
  Tests live in `contracts/test-utils/tests/`, named `cNN_*` after the spec matrix.
- `core/src/` shared TS: `scval.ts` (XDR encoders), `auth.ts` (smart-account
  signing via the SDK's `authorizeEntry`), `flow.ts` (prepare -> sign -> check
  -> relay), `relay.ts` (OZ Channels + fee-payer fallback, uint32 fee guard),
  `setup.ts` (one-transaction wallet or Parent-signed split setup during fee spikes), `wallet.ts` (rule
  layout + calls), `errors.ts` (codes -> plain English).
- `scripts/` CLI entry points (see package.json).
- `web/` Next.js app; API routes in `web/app/api/*` only prepare and relay.
  Keys never leave the browser.

## Conventions

- Contract error codes: SafeOrbit uses 5000-5039 (OZ uses 3000-3227).
- Every stateful policy keys storage by `(smart_account, rule_id)` and calls
  `smart_account.require_auth()` in install / enforce / uninstall.
- Policies run in insertion order; create a rule with its first policy and
  append the rest with `add_policy` (OZ's policy map is sorted by address).
- Time in contracts is ledgers, never timestamps.
- Secrets: only `.env` and `.safeorbit/` (both git-ignored). The web app needs
  `INVITE_SIGNING_SECRET` on Vercel (falls back to a key derived from the fee payer locally).
- Device-signed requests: `x-so-key`, `x-so-ts`, `x-so-sig` (see `web/lib/server/auth.ts`).

## Environment notes

- Behind an HTTPS proxy, Node's fetch needs `NODE_USE_ENV_PROXY=1`.
- Rebuilding contracts needs Stellar CLI 30.0.1 (`stellar contract build`);
  soroban-sdk 28 refuses plain `cargo build` for wasm.
