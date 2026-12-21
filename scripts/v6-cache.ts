// Never export raw inputs or ledgers. Only the producer may create the input snapshot.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { privateCache } from "../src/db/transfer-cache.js";

const key = process.env.INTEL_CACHE_KEY;
if (!key) throw Error("Missing V6 cache key");
const mode = process.argv[2];
if (!["pack","unpack","restore","save"].includes(mode ?? "")) throw Error("Invalid cache action");
const inputs = mode === "pack" || mode === "unpack";
const name = inputs ? "v6-input" : "v6-history";
const paths = inputs ? ["engine/matches.json", "analyst/history.json", "analyst/tactics.json",
  "out/v3-shadow.json", "out/v4-ledger.json"] : ["out/v6/ledger.gz"];
const dir = "exports/" + name;
const cache = privateCache<Record<string, Buffer>>(name, key, dir);
if (mode === "pack" || mode === "save") {
  cache.write(Object.fromEntries(paths.map(p => [p,readFileSync("research/" + p)])));
} else if (inputs || existsSync(dir + "/" + name + ".enc")) {
  const files = cache.read();
  if (!files) throw Error("Cannot authenticate V6 cache");
  for (const p of paths) {
    const data = files[p];
    if (!Buffer.isBuffer(data)) throw Error("Incomplete V6 cache");
    mkdirSync(dirname("research/" + p), {recursive:true});
    writeFileSync("research/" + p, data, {mode:0o600});
  }
} else {
  throw Error("V6 ledger missing. Restore the encrypted history before continuing.");
}
