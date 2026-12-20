/**
 * PIN hashing for the device. The normal PIN and the Duress PIN are stored
 * ONLY on the Parent's device, as salted PBKDF2-SHA256 hashes. Nothing about
 * the Duress PIN ever goes on-chain.
 */
const ITERATIONS = 150_000;

const toHex = (b: ArrayBuffer | Uint8Array) =>
  Array.from(b instanceof Uint8Array ? b : new Uint8Array(b))
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");

export function newSalt(): string {
  return toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
}

export async function hashPin(pin: string, saltHex: string): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, key, 256);
  return toHex(bits);
}

export interface PinRecord {
  salt: string;
  normal: string;
  duress: string;
}

export async function makePinRecord(normalPin: string, duressPin: string): Promise<PinRecord> {
  if (normalPin === duressPin) throw new Error("The two PINs must be different.");
  if (!/^\d{4,8}$/.test(normalPin) || !/^\d{4,8}$/.test(duressPin)) throw new Error("PINs must be 4 to 8 digits.");
  const salt = newSalt();
  return { salt, normal: await hashPin(normalPin, salt), duress: await hashPin(duressPin, salt) };
}

/** Constant-time-ish compare of both hashes; always computes once. */
export async function checkPin(rec: PinRecord, pin: string): Promise<"normal" | "duress" | "wrong"> {
  const h = await hashPin(pin, rec.salt);
  const eq = (a: string, b: string) => {
    let d = a.length ^ b.length;
    for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  };
  const isNormal = eq(h, rec.normal);
  const isDuress = eq(h, rec.duress);
  return isNormal ? "normal" : isDuress ? "duress" : "wrong";
}
