"use client";
// @stellar/stellar-sdk and @safeorbit/core use Buffer; browsers do not ship it.
import { Buffer } from "buffer";
if (typeof globalThis !== "undefined" && !(globalThis as { Buffer?: unknown }).Buffer) {
  (globalThis as { Buffer?: unknown }).Buffer = Buffer;
}
export {};
