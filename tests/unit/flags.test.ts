import { describe, expect, it } from "vitest";
import { flagCrest, flagOf } from "../../src/dashboard/flags.js";
import { crest } from "../../src/dashboard/page.js";

describe("league flags", () => {
  it("gives each competition its country's flag, from either code style", () => {
    expect(flagOf("por.taca.portugal")).toBe("🇵🇹");
    expect(flagOf("pt.1")).toBe("🇵🇹");
    expect(flagOf("ger.2")).toBe(flagOf("de.1"));
    expect(flagOf("eng.league_cup")).toBe("🏴󠁧󠁢󠁥󠁮󠁧󠁿");
    expect(flagOf("en.1")).toBe("🏴󠁧󠁢󠁥󠁮󠁧󠁿");
    expect(flagOf("sco.cis")).toBe("🏴󠁧󠁢󠁳󠁣󠁴󠁿");
    expect(flagOf("uefa.europa.conf")).toBe("🇪🇺");
    expect(flagOf("nba")).toBe("🇺🇸");
    expect(flagOf("xyz.1")).toBe("");
  });

  it("puts the flag in a crest's slot when a league has no logo", () => {
    expect(crest(null, 16, "rsa.1")).toBe(flagCrest("rsa.1"));
    expect(crest(null, 16, "rsa.1")).toContain("🇿🇦");
    expect(crest("https://media.api-sports.io/football/leagues/39.png", 16, "en.1")).toContain("<img");
    expect(crest(null)).toBe(`<span class="crest" aria-hidden="true"></span>`);
  });
});
