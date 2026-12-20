/**
 * Signing Soroban authorization entries for a SafeOrbit smart account.
 *
 * OZ stellar-accounts signers do NOT sign the host's signature payload
 * directly. They sign sha256(XDR(AuthDigestPreimage { account,
 * signature_payload, context_rule_ids })), which binds the selected rule ids
 * into the signature (rule-downgrade protection).
 *
 * We let the SDK's `authorizeEntry` build the host payload, so both legacy
 * address credentials and Protocol 30 (CAP-71) address-bound V2 credentials
 * are handled exactly as the network expects.
 */
import { Address, authorizeEntry, hash, Keypair, xdr } from "@stellar/stellar-sdk";
import { authDigestPreimage, authPayload, type SignerSpec } from "./scval.js";

export type SignFn = (digest: Uint8Array) => Uint8Array | Promise<Uint8Array>;

export interface AccountSigner {
  spec: SignerSpec;
  sign: SignFn;
}

/** An Ed25519 key used as an External signer through the OZ verifier. */
export function ed25519Signer(kp: Keypair, verifier: string): AccountSigner {
  return {
    spec: { kind: "External", verifier, publicKey: kp.rawPublicKey() },
    sign: (digest) => kp.sign(Buffer.from(digest)),
  };
}

/** Number of auth contexts `__check_auth` will see for this entry. */
export function countContexts(inv: xdr.SorobanAuthorizedInvocation): number {
  return 1 + inv.subInvocations.reduce((n: number, s: xdr.SorobanAuthorizedInvocation) => n + countContexts(s), 0);
}

function addressCreds(c: xdr.SorobanCredentials): xdr.SorobanAddressCredentials | null {
  switch (c.type) {
    case "sorobanCredentialsAddress":
      return c.address;
    case "sorobanCredentialsAddressV2":
      return c.addressV2;
    case "sorobanCredentialsAddressWithDelegates":
      return c.addressWithDelegates.addressCredentials;
    default:
      return null;
  }
}

/** The address an entry authorizes for, or null for source-account auth. */
export function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const c = addressCreds(entry.credentials);
  return c ? Address.fromScAddress(c.address).toString() : null;
}

export function entrySignatureExpiration(entry: xdr.SorobanAuthorizationEntry): number | null {
  return addressCreds(entry.credentials)?.signatureExpirationLedger ?? null;
}

/** What each smart-account signer signs, given the host payload. */
export function digestFor(account: string, payload: Uint8Array, ruleIds: number[]): Uint8Array {
  return hash(authDigestPreimage(account, payload, ruleIds).toXDR());
}

export interface SmartAccountSignOpts {
  account: string;
  ruleId: number;
  signers: AccountSigner[];
  validUntilLedger: number;
  networkPassphrase: string;
  /** Signatures collected earlier (co-sign: Parent signs now, Guardian later). */
  existing?: Array<[SignerSpec, Uint8Array]>;
}

/**
 * Signs a smart-account entry with every given signer, selecting `ruleId`
 * for every auth context of the entry.
 */
export async function signSmartAccountEntry(
  entry: xdr.SorobanAuthorizationEntry,
  opts: SmartAccountSignOpts,
): Promise<xdr.SorobanAuthorizationEntry> {
  const ruleIds = Array(countContexts(entry.rootInvocation)).fill(opts.ruleId);
  return authorizeEntry(
    entry,
    async (_preimage: unknown, payload: Uint8Array) => {
      const digest = digestFor(opts.account, payload, ruleIds);
      const sigs: Array<[SignerSpec, Uint8Array]> = [...(opts.existing ?? [])];
      for (const s of opts.signers) sigs.push([s.spec, await s.sign(digest)]);
      return { signatureScVal: authPayload(sigs, ruleIds), address: opts.account };
    },
    opts.validUntilLedger,
    opts.networkPassphrase,
    opts.account,
  );
}

/**
 * For co-signing across devices: the digest a signer must sign for `entry`
 * at `validUntilLedger`, without changing the entry.
 */
export async function pendingDigest(
  entry: xdr.SorobanAuthorizationEntry,
  account: string,
  ruleId: number,
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<Uint8Array> {
  let out: Uint8Array | null = null;
  const ruleIds = Array(countContexts(entry.rootInvocation)).fill(ruleId);
  await authorizeEntry(
    entry,
    async (_p: unknown, payload: Uint8Array) => {
      out = digestFor(account, payload, ruleIds);
      return { signatureScVal: xdr.ScVal.scvVoid(), address: account };
    },
    validUntilLedger,
    networkPassphrase,
    account,
  );
  return out!;
}

/** Signs an entry for a classic G... account (Guardian, duress key). */
export function signClassicEntry(
  entry: xdr.SorobanAuthorizationEntry,
  kp: Keypair,
  validUntilLedger: number,
  networkPassphrase: string,
): Promise<xdr.SorobanAuthorizationEntry> {
  return authorizeEntry(entry, kp, validUntilLedger, networkPassphrase, kp.publicKey());
}
