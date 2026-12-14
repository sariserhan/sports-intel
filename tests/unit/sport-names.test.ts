import { describe, expect, it } from "vitest";

import { Markup, SPORT_NAMES_SCRIPT, sportTag } from "../../src/dashboard/sport-names.js";

type Win = { SI_US: boolean; SI_SPORT(key: string, name: string): string; SI_US_VIEWER(zone: string, lang: string): boolean };

/** Runs the page's script with a given time zone and language, without a document. */
function run(zone: string, lang: string): Win {
  const win = {} as Win;
  const RealIntl = Intl;
  const fakeIntl = { ...RealIntl, DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: zone }) }) };
  new Function("window", "Intl", "navigator", "document", SPORT_NAMES_SCRIPT)(win, fakeIntl, { language: lang }, undefined);
  return win;
}

describe("sport names for a reader in the US", () => {
  it("knows a US reader by time zone, and by language only when the zone is unknown", () => {
    const { SI_US_VIEWER: us } = run("Europe/London", "en-GB");
    expect(us("America/New_York", "en-GB")).toBe(true);
    expect(us("America/Indiana/Indianapolis", "tr-TR")).toBe(true);
    expect(us("Pacific/Honolulu", "en")).toBe(true);
    expect(us("America/Toronto", "en-US")).toBe(false);
    expect(us("Europe/Istanbul", "en-US")).toBe(false);
    expect(us("", "en-US")).toBe(true);
    expect(us("", "en-GB")).toBe(false);
  });

  it("calls football Soccer and American football Football in the US only", () => {
    const us = run("America/Chicago", "en-US");
    expect(us.SI_US).toBe(true);
    expect(us.SI_SPORT("soccer", "Football")).toBe("Soccer");
    expect(us.SI_SPORT("football", "American football")).toBe("Football");
    expect(us.SI_SPORT("basketball", "Basketball")).toBe("Basketball");
    expect(us.SI_SPORT("soccer", "football")).toBe("soccer");
    const uk = run("Europe/London", "en-GB");
    expect(uk.SI_US).toBe(false);
    expect(uk.SI_SPORT("soccer", "Football")).toBe("Football");
  });

  it("marks only the two names that change, escaped", () => {
    expect(sportTag("soccer", "Football")).toBe('<span data-sn="soccer">Football</span>');
    expect(sportTag("basketball", "Basketball")).toBe("Basketball");
    expect(sportTag("football", "<x>")).toBe('<span data-sn="football">&lt;x&gt;</span>'.replace("&lt;", "&#60;").replace("&gt;", "&#62;"));
    expect(String(new Markup("<b>a</b>"))).toBe("<b>a</b>");
  });
});
