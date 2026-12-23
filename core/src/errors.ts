/**
 * Contract error codes -> plain English. The Parent never sees a code first;
 * judges and the Guardian can expand "Details" to see it.
 */
export const ERROR_TEXT: Record<number, { title: string; detail: string }> = {
  5001: { title: "Wallet is paused", detail: "Your Guardian has paused this wallet for your safety. Call your Guardian." },
  5002: { title: "Safety rule missing", detail: "This wallet's safety rule is not set up, so nothing can be sent." },
  5003: { title: "Not allowed", detail: "Only your Guardian can do this." },
  5004: { title: "No signature", detail: "The request was not signed." },
  5011: { title: "Not a trusted contact", detail: "This person is not in your trusted contacts, so the money was not sent." },
  5012: { title: "Not supported", detail: "Your wallet can only send money to contacts." },
  5013: { title: "No signature", detail: "The request was not signed." },
  5014: { title: "Unsupported address", detail: "This kind of address is not supported. Ask the person for their regular address." },
  5021: { title: "New contact is waiting", detail: "New contacts wait a little before you can send them money. Your Guardian can approve them now." },
  5031: { title: "Not allowed", detail: "That change needs your Guardian." },
  5039: { title: "Not allowed", detail: "This core safety rule can never be removed." },
  3002: { title: "Needs your Guardian", detail: "This action needs your Guardian's approval too." },
  3202: { title: "Needs your Guardian", detail: "This amount is above your daily limit. Your Guardian needs to approve it." },
  3221: { title: "Daily limit reached", detail: "This is more than your daily limit. Ask your Guardian to approve it." },
};

export const ERROR_NAME: Record<number, string> = {
  5001: "Frozen",
  5002: "NotInstalled",
  5003: "Unauthorized",
  5004: "NoSigner",
  5005: "AlreadyInstalled",
  5011: "PayeeNotAllowed",
  5012: "UnsupportedFunction",
  5013: "NoSigner",
  5014: "InvalidRecipient",
  5015: "NotInstalled",
  5016: "Unauthorized",
  5017: "AlreadyInstalled",
  5018: "TooManyPayees",
  5021: "PayeeCoolingDown",
  5022: "NotInstalled",
  5023: "UnsupportedFunction",
  5024: "NoSigner",
  5025: "PayeeUnknown",
  5026: "NotPending",
  5027: "AlreadyInstalled",
  5028: "InvalidRecipient",
  5031: "FunctionNotAllowed",
  5032: "NoSigner",
  5033: "WrongAccount",
  5039: "CannotRemoveAdminRule",
  3002: "UnvalidatedContext",
  3202: "NotAllowed (threshold)",
  3221: "SpendingLimitExceeded",
};

/** Extracts the innermost contract error code from an RPC error string. */
export function contractErrorCode(message: string): number | null {
  const m = message.match(/Error\(Contract, #(\d+)\)/);
  return m ? Number(m[1]) : null;
}

export class SafeOrbitError extends Error {
  readonly code: number | null;
  readonly raw: string;
  constructor(raw: string, code: number | null = contractErrorCode(raw)) {
    code ??= contractErrorCode(raw);
    const known = code !== null ? ERROR_TEXT[code] : undefined;
    super(known ? `${known.title} (${ERROR_NAME[code!] ?? "code"} ${code})` : raw.slice(0, 300));
    this.name = "SafeOrbitError";
    this.code = code;
    this.raw = raw;
  }
  get friendly() {
    return this.code !== null ? ERROR_TEXT[this.code] : undefined;
  }
}

// ---- network congestion -----------------------------------------------------

/** A Stellar transaction's total fee must fit in a uint32 (stroops). */
export const UINT32_MAX = 4_294_967_295n;

/** Plain-English copy shown when testnet fees spike. */
export const NETWORK_BUSY = {
  title: "Network is busy right now",
  detail: "Stellar testnet is experiencing a brief traffic spike. Your invite link is still valid — please tap Try again in a moment.",
} as const;

/**
 * The network asked for more fee than a single transaction can carry
 * (resource fee spike), or stayed unavailable after bounded retries.
 * Callers may split the work into smaller transactions or ask the user to retry.
 */
export class NetworkCongestedError extends Error {
  readonly feeStroops?: bigint;
  constructor(reason: string, feeStroops?: bigint) {
    super(`Network congested: ${reason}`);
    this.name = "NetworkCongestedError";
    this.feeStroops = feeStroops;
  }
}

/** True for our typed error and for the SDK's uint32 fee overflow message. */
export function isFeeOverflow(e: unknown): boolean {
  if (e instanceof NetworkCongestedError) return true;
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return /exceeds the maximum uint32 value/i.test(msg);
}
