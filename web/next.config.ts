import type { NextConfig } from "next";
import { resolve } from "node:path";

const config: NextConfig = {
  transpilePackages: ["@safeorbit/core"],
  outputFileTracingRoot: resolve(process.cwd(), ".."),
  turbopack: { root: resolve(process.cwd(), "..") },
};

export default config;
