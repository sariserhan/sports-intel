import { describe, expect, it } from "vitest";

import { canonicalJson, contentHash } from "../../src/canonical.js";
import { assertSeparateDatabases } from "../../src/config.js";
import { SOURCES, SourceBlockedError, assertCollectable, assertUse, getSource } from "../../src/registry/sources.js";

describe("rights gate", () => {
  it("allows only what was verified for openfootball", () => {
    expect(() => assertUse("openfootball-football-json", "research")).not.toThrow();
    expect(() => assertUse("openfootball-football-json", "ml_training")).not.toThrow();
  });

  it("blocks commercial use for every source today", () => {
    for (const source of SOURCES) {
      expect(() => assertUse(source.sourceId, "commercial"), source.sourceId).toThrow(SourceBlockedError);
    }
  });

  it("allows LeagueCred's upstream results for private research only, on the owner's decision", () => {
    for (const source of ["espn-web", "football-data-org"]) {
      for (const purpose of ["identity_join", "research", "ml_training"] as const) expect(() => assertUse(source, purpose)).not.toThrow();
      for (const purpose of ["commercial", "redistribution"] as const) expect(() => assertUse(source, purpose)).toThrow(SourceBlockedError);
      const definition = SOURCES.find((entry) => entry.sourceId === source)!;
      expect(definition.termsStatus).toBe("owner_accepted");
      expect(definition.collection).toBe("blocked");
    }
  });

  it("never lets an owner's acceptance stand in for verified terms", () => {
    for (const source of SOURCES.filter((entry) => entry.termsStatus === "owner_accepted")) {
      expect([source.commercialUse, source.redistributionUse]).toEqual(["prohibited", "prohibited"]);
    }
  });

  it("refuses an unknown source and an unknown purpose", () => {
    expect(() => assertUse("nobody", "research")).toThrow(SourceBlockedError);
    expect(() => assertUse("openfootball-football-json", "resale" as never)).toThrow(SourceBlockedError);
  });

  it("will not collect a blocked source, or one that costs money", () => {
    expect(() => assertCollectable(getSource("football-data-uk"))).toThrow(SourceBlockedError);
    expect(() => assertCollectable({ ...getSource("openfootball-football-json"), costUsdPerRequest: 0.01 })).toThrow(/paid-API limit/);
  });

  it("has no enabled source that costs money or lacks evidence", () => {
    for (const source of SOURCES.filter((candidate) => candidate.collection === "enabled")) {
      expect(source.costUsdPerRequest).toBe(0);
      expect(source.evidence.length).toBeGreaterThan(20);
    }
  });

  it("never grants a use on terms nobody could read", () => {
    for (const source of SOURCES.filter((candidate) => candidate.termsStatus === "unreachable" || candidate.termsStatus === "unverified")) {
      expect([source.researchUse, source.mlUse, source.commercialUse]).not.toContain("permitted");
    }
  });
});

describe("canonical hashing", () => {
  it("ignores key order", () => {
    expect(contentHash({ a: 1, b: { c: 2, d: 3 } })).toBe(contentHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(canonicalJson({ b: 1, a: undefined })).toBe('{"b":1}');
  });
});

describe("database separation", () => {
  it("refuses the same database twice", () => {
    expect(() => assertSeparateDatabases("postgres://a:b@h:1/db", "postgres://c:d@h:1/db")).toThrow(/same database/);
    expect(() => assertSeparateDatabases("postgres://a:b@h:1/db", "postgres://c:d@h:2/db")).not.toThrow();
  });
});
