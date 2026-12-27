import { describe, expect, it } from "vitest";

import { failedStatus } from "../../src/collector/collect.js";

describe("failedStatus", () => {
  const url = "https://raw.githubusercontent.com/openfootball/europe/master/scotland/2026-27_sco1.txt";
  it("warns when a server answered 5xx through every retry", () => {
    expect(failedStatus({ status: "failed", error: `${url} failed after 4 attempts: HTTP 503` })).toBe("warning");
    expect(failedStatus(`${url} failed after 4 attempts: HTTP 500`)).toBe("warning");
  });
  it("still fails on anything else", () => {
    expect(failedStatus({ status: "failed", error: `${url} failed after 4 attempts: HTTP 429` })).toBe("failed");
    expect(failedStatus({ status: "failed", error: `${url} failed after 4 attempts: network error` })).toBe("failed");
    expect(failedStatus({ status: "failed", error: `${url} answered 404.` })).toBe("failed");
    expect(failedStatus("boom")).toBe("failed");
    expect(failedStatus({ status: "failed" })).toBe("failed");
    expect(failedStatus(null)).toBe("failed");
  });
});
