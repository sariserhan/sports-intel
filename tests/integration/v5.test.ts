import { it, expect } from "vitest";
import { gunzipSync } from "node:zlib";
import { createIntelDatabase, databaseUrl } from "./harness.js";
import { v5Fixture } from "../unit/v5-fixture.js";
import { meterDatabase } from "../../src/db/meter.js";
import { publishSite } from "../../src/dashboard/site.js";

it("uses the existing schema and isolates V5 insert failures inside one publication", async () => {
  meterDatabase(databaseUrl("postgres"));
  const db = await createIntelDatabase();
  try {
    const { sql } = db;
    const { data, input, v5 } = v5Fixture();
    const ok = await publishSite(sql, data, { ...input, v5 });
    const [row] = await sql`select count(distinct built_at) as runs, count(*) as n from site_sections`;
    expect(Number(row!.runs)).toBe(1);
    expect(Number(row!.n)).toBe(ok.parts);
    expect(ok.v5Bytes).toBeGreaterThan(0);
    expect(ok.v5Wire?.received).toBeGreaterThan(0);
    expect(ok.v5Wire?.sent).toBeGreaterThan(ok.v5Bytes!);
    console.info("V5 insert", ok.v5Wire, "stored", ok.v5Bytes);
    await sql`alter table site_sections add constraint test_failure check (kind <> 'data:v5') not valid`;
    const fallback = await publishSite(sql, data, { ...input, v5 });
    expect(fallback.parts).toBe(ok.parts - 1);
    const [meta] = await sql`select body_gz from site_sections where kind='meta' order by built_at desc limit 1`;
    const m = JSON.parse(gunzipSync(meta!.body_gz).toString());
    expect(m.forecastsV5).toBeUndefined();
    expect(m.forecasts.kind).toBe("data:v4");
  } finally {
    await db.drop();
  }
});
