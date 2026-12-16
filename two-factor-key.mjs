import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Keep this independent of JWT rotation and outside the database and client build.
export function ensureTwoFactorKey(file) {
  if (process.env.TWO_FACTOR_KEY || !existsSync(file)) return;
  const settings = parseEnv(readFileSync(file, "utf8"));
  if (settings.TWO_FACTOR_KEY) return;
  appendFileSync(file, `\nTWO_FACTOR_KEY=${randomBytes(32).toString("hex")}\n`);
  console.log("Added a private two-factor encryption key to the environment file.");
}
