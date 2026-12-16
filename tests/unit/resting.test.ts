import { describe, expect, it } from "vitest";

import { restingLine, slugify } from "../../src/dashboard/resting.js";

const resting = [{ competition: "fra.1", last: "2026-12-13", next: "2027-01-02" }, { competition: "tur.1", last: "2026-12-14", next: null }];

describe("the leagues not playing this week", () => {
  it("links each league to ScoreVane's return page when given the leagues address", () => {
    const html = restingLine(resting as never, new Set(), "/leagues/");
    expect(html).toContain('<a class="bs-rest-x" href="/leagues/ligue-1/return"');
    expect(html).toContain('href="/leagues/super-lig/return"');
    expect(html).toContain("back Jan 2");
  });
  it("stays plain text without it, and leaves out leagues the tab shows", () => {
    const html = restingLine(resting as never, new Set(["tur.1"]));
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("Süper Lig");
  });
  it("makes the same slugs as ScoreVane", () => {
    expect(slugify("Brasileirão")).toBe("brasileirao");
    expect(slugify("2. Bundesliga")).toBe("2-bundesliga");
  });
});
