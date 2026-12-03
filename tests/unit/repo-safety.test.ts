import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" }).split("\n").filter(Boolean);
const textFiles = tracked.filter((path) => !/\.(lock|ya?ml\.lock)$/.test(path) && path !== "pnpm-lock.yaml" && path !== "tests/unit/repo-safety.test.ts");

const SECRET_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["a Postgres URL with credentials on a non-local host", /postgres(?:ql)?:\/\/[^\s:"'@]+:[^\s"'@]+@(?!localhost|127\.0\.0\.1|\.\.\.)[a-z0-9.-]+\.[a-z]{2,}/i],
  ["a Neon endpoint", /ep-[a-z]+-[a-z]+-[a-z0-9]+(?:-pooler)?\.[a-z0-9.-]*neon\.tech/i],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["an Anthropic or OpenAI key", /\bsk-(ant-)?[A-Za-z0-9-]{24,}\b/],
];

describe("what Git can hold", () => {
  it("tracks no environment file except the example", () => {
    expect(tracked.filter((path) => /(^|\/)\.env(\.|$)/.test(path) && path !== ".env.example")).toEqual([]);
  });

  it.each(SECRET_PATTERNS)("contains no %s", (_name, pattern) => {
    expect(textFiles.filter((path) => pattern.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it("contains no database dump", () => {
    const dumps = textFiles.filter((path) => /-- PostgreSQL database dump/.test(readFileSync(path, "utf8")) || /\.(dump|bak|sql\.gz)$/.test(path));
    expect(dumps).toEqual([]);
  });

  it("holds no unexpectedly large file", () => {
    expect(tracked.filter((path) => path !== "pnpm-lock.yaml" && statSync(path).size > 1_500_000)).toEqual([]);
  });

  it("keeps forecasting and paper decisions running after a failed source", () => {
    const workflow = readFileSync(".github/workflows/daily-collect.yml", "utf8");
    for (const step of ["Forecast upcoming fixtures", "Run the paper study"]) {
      expect(workflow.slice(workflow.indexOf(step), workflow.indexOf(step) + 220)).toContain("!cancelled()");
    }
  });

  it("refers to secrets in workflows only through the secrets store", () => {
    for (const file of ["daily-collect.yml", "midday-refresh.yml"]) {
      const workflow = readFileSync(`.github/workflows/${file}`, "utf8");
      expect(workflow).toMatch(/secrets\.INTEL_DATABASE_URL/);
      expect(workflow).not.toMatch(/echo .*(URL|secrets)/i);
    }
  });

  it("keeps the midday refresh from collecting, migrating or overlapping the daily run", () => {
    const workflow = readFileSync(".github/workflows/midday-refresh.yml", "utf8");
    expect(workflow).toContain("group: daily-collection");
    expect(workflow).not.toMatch(/intel (collect|migrate)\b/);
    // Restores the daily run's caches without saving over them.
    expect(workflow).not.toMatch(/uses: actions\/cache@/);
  });
});
