// Load the sibling's unmodified TypeScript from disk, with no Next runtime or database.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import ts from "typescript";
import { v5Fixture } from "../tests/unit/v5-fixture.js";
import { siteRows } from "../src/dashboard/site.js";
import { renderDashboard } from "../src/dashboard/page.js";

const root = resolve(process.argv[2] ?? "../scorevane", "src");
const req = createRequire(resolve(root, "intel/parts.ts"));
const { data, input, v5 } = v5Fixture();
const run = "2027-01-12 14:03:00.123456+00";
const result = JSON.parse(readFileSync("docs/v5-results.json", "utf8"));
v5.payload.performance.replay = result;
const bodies = new Map(siteRows(data, { ...input, v5 }).map((r) => [r.kind, gzipSync(r.body, { level: 9 })]));
const sql = async (_: unknown, kind = "meta", stamp = run) => {
  assert.equal(stamp, run);
  return bodies.has(kind) ? [{ run, body_gz: bodies.get(kind) }] : [];
};
const modules: Record<string, any> = {
  "next/cache": { cacheLife() {}, cacheTag() {} },
  "@/admin/payload": { countPayload() {} },
  "@/db": { retryConnect: (f: () => unknown) => f() },
  "@/intel/db": { intelSql: () => sql },
};
function load(name: string): any {
  if (modules[name]) return modules[name];
  if (name === "zod" || name === "node:zlib") return req(name);
  assert.match(name, /^(?:@\/(?:intel|lib|espn)\/|\.\/)[a-z0-9-]+$/);
  const file = resolve(root, name.replace(/^@\//, "").replace(/^\.\//, "intel/") + ".ts");
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("exports", "require", js)(exports, load);
  return (modules[name] = exports);
}
const reader = load("@/intel/parts");
const meta = await reader.readIntelMeta();
assert.equal(meta.run, run);
assert.equal(meta.forecasts.kind, "data:v4");
assert.equal(meta.forecastsV5.kind, "data:v5");
assert.equal((await reader.readV4(meta)).get("77").id, "77");
assert.equal(JSON.parse(await reader.readIntelPart("data:v5", run)).games[0].id, "77");
assert.equal(JSON.parse(await reader.readIntelPart(reader.BUILD_DATA, run)).board.games[0].id, "77");
assert.match(await reader.readIntelPart("tab:build", run), /id="bs-data" data-src=/);
assert.ok((await reader.readPredictionRows(meta)).rows.length);
for (const tab of meta.tabs) assert.ok(await reader.readIntelPart("tab:" + tab, run));
const before = gzipSync(renderDashboard(data, input), { level: 9 }).length;
const after = gzipSync(renderDashboard(data, { ...input, v5 }), { level: 9 }).length;
console.log({ tabs: meta.tabs.length, sectionBytes: bodies.get("data:v5")!.length, privateDelta: after - before });
