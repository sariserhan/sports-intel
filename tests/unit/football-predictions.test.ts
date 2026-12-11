import { describe, expect, it } from "vitest";

import { renderFootballRecord } from "../../src/dashboard/football-predictions.js";
import { data } from "./football-fixture.js";


describe("every other football competition on Predictions", () => {
  it("has a record table for the other competitions", () => {
    const html = renderFootballRecord(data);
    expect(html).toContain("Every other competition: how the forecasts have done");
    expect(html).toContain("<b>0.511</b>");
  });

  it("leaves the record out when the daily run has not written the file", () => {
    expect(renderFootballRecord(null)).toBe("");
  });
});
