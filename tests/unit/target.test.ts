import { describe, expect, it } from "vitest";

import { ProductionGuardError, endpointId, resolveAccess } from "../../src/db/target.js";

const HOST = "ep-calm-lake-123-pooler.c-2.example";
const NEON = `postgresql://owner:pw@${HOST}/neondb?sslmode=require&channel_binding=require`;
const LOCAL = "postgresql://intel:intel@localhost:55450/sports_intel";

describe("resolveAccess", () => {
  it("leaves a local database writable", () => {
    expect(resolveAccess(LOCAL, {}, { production: false })).toMatchObject({ readOnly: false, url: LOCAL });
  });

  it("makes a remote database read-only by default, and uses the direct host", () => {
    const access = resolveAccess(NEON, {}, { production: false });
    expect(access.readOnly).toBe(true);
    expect(access.url).not.toContain("-pooler");
    expect(access.url).not.toContain("channel_binding");
  });

  it("refuses the flag alone", () => {
    expect(() => resolveAccess(NEON, {}, { production: true })).toThrow(ProductionGuardError);
  });

  it("refuses a confirmation for a different endpoint", () => {
    expect(() => resolveAccess(NEON, { INTEL_PRODUCTION_CONFIRM: "ep-other" }, { production: true })).toThrow(/ep-calm-lake-123/);
  });

  it("does not write on the confirmation alone", () => {
    expect(resolveAccess(NEON, { INTEL_PRODUCTION_CONFIRM: endpointId(NEON) }, { production: false }).readOnly).toBe(true);
  });

  it("writes with the flag and the matching endpoint", () => {
    expect(resolveAccess(NEON, { INTEL_PRODUCTION_CONFIRM: "ep-calm-lake-123" }, { production: true }).readOnly).toBe(false);
  });

  it("lets the hosted workflow write", () => {
    expect(resolveAccess(NEON, { GITHUB_ACTIONS: "true" }, { production: false }).readOnly).toBe(false);
  });
});
