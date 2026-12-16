import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { ensureTwoFactorKey } from "./two-factor-key.mjs";

const secret = () => randomBytes(32).toString("hex");
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const settings = [
  `SWEETY_DB_PASSWORD=${secret()}`,
  `SWEETY_JWT_SECRET=${secret()}`,
  `TWO_FACTOR_KEY=${secret()}`,
  `SWEETY_TIMEZONE=${timezone}`,
  "SWEETY_WEB_PORT=8080",
];

try {
  writeFileSync(new URL("./.env", import.meta.url), settings.join("\n") + "\n", { flag: "wx", mode: 0o600 });
  console.log("Created private Compose settings in the root .env.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Keeping your existing root .env.");
  ensureTwoFactorKey(new URL("./.env", import.meta.url));
}
