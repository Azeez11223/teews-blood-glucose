import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import concurrently from "concurrently";
import getPort from "get-port";
import { ensureTwoFactorKey } from "./two-factor-key.mjs";

// Read just the preferred port without passing server secrets to Vite.
ensureTwoFactorKey("server/.env");
const serverEnv = existsSync("server/.env") ? parseEnv(readFileSync("server/.env", "utf8")) : {};
const preferred = Number(process.env.PORT || serverEnv.PORT || 5000);
const port = await getPort({ port: [preferred, 5001, 5002] });
const redisPassword = process.argv.includes("--redis") ? randomBytes(32).toString("hex") : null;
const redisEnv = redisPassword ? { REDIS_URL: `redis://:${redisPassword}@127.0.0.1:6380` } : {};
const redisEnabled = Boolean(redisPassword || (process.env.REDIS_URL ?? serverEnv.REDIS_URL));

if (port !== preferred) {
  console.log(`Port ${preferred} is in use. Starting the Sweety API on port ${port} instead.`);
}

const { result } = concurrently(
  [
    ...(redisPassword ? [{
      name: "redis",
      prefixColor: "magenta",
      command: "docker compose -f docker-compose.dev.yml up --abort-on-container-exit",
      env: { DEV_REDIS_PASSWORD: redisPassword },
    }] : []),
    {
      name: "server",
      prefixColor: "blue",
      command: "npm --prefix server start",
      env: { PORT: String(port), ...redisEnv },
    },
    {
      name: "client",
      prefixColor: "green",
      command: "npm --prefix client run dev",
      env: { VITE_API_URL: `http://localhost:${port}/api` },
    },
    ...(redisEnabled ? [{
      name: "worker",
      prefixColor: "yellow",
      command: "npm --prefix server run worker",
      env: redisEnv,
    }] : []),
  ],
  { prefix: "name", killOthersOn: ["success", "failure"] },
);

result.catch(() => {
  process.exitCode = 1;
});
