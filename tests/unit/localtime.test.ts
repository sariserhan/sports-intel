import { describe, expect, it } from "vitest";

import { at, kick, LOCAL_SCRIPT } from "../../src/dashboard/localtime.js";

describe("times in the viewer's zone", () => {
  it("writes the exact instant for the browser, with UTC text until the script runs", () => {
    expect(at("2026-12-08T00:30:00Z")).toBe('<time datetime="2026-12-08T00:30:00.000Z" data-f="clock">00:30</time>');
    expect(at(new Date("2026-12-08T00:30:00Z"), "full")).toBe('<time datetime="2026-12-08T00:30:00.000Z" data-f="full">Tue 8 Dec 00:30 UTC</time>');
    expect(at(null)).toBe("");
    expect(kick("2026-12-08T00:30Z")).toBe(' data-kick="2026-12-08T00:30:00.000Z"');
    expect(kick("not a date")).toBe("");
  });

  it("files each game under its local date, and never writes NaN", () => {
    expect(LOCAL_SCRIPT).toContain("localDay(r.dataset.kick)");
    expect(LOCAL_SCRIPT).not.toContain("NaN");
  });
});
