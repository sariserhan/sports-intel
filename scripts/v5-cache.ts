// Actions caches in this public project must contain authenticated ciphertext only.
// Never restore a receipt, pending forecasts, or a rendered section from a past run.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { privateCache } from "../src/db/transfer-cache.js";

if (!process.env.INTEL_CACHE_KEY) throw new Error("No private cache key");
const root = "research/out/v5";
const cache = privateCache<Record<string, Buffer>>("v5", process.env.INTEL_CACHE_KEY, "exports/v5-private");
const allowed = /^(?:(?:features|ledger|[a-f0-9]{64})\.gz|(?:active|training)\.json)$/;
mkdirSync(root, { recursive: true });
if (process.argv[2] === "restore") {
  for (const [name, value] of Object.entries(cache.read() ?? {})) {
    if (allowed.test(name)) writeFileSync(root + "/" + name, value, { mode: 0o600 });
  }
} else if (process.argv[2] === "save") {
  const pointer = JSON.parse(readFileSync(root + "/active.json", "utf8"));
  const files = ["features.gz", "ledger.gz", "active.json", "training.json", pointer.id + ".gz", pointer.previous + ".gz"];
  cache.write(
    Object.fromEntries(
      files.filter((f) => allowed.test(f) && existsSync(root + "/" + f)).map((f) => [f, readFileSync(root + "/" + f)]),
    ),
  );
} else throw new Error("Expected save or restore");
