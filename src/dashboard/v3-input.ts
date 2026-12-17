import type { Analyst, AnalystGame } from "./analyst.js";
import { blockers } from "./check.js";
import type { Dashboard } from "./data.js";
import { ESPN_CODE } from "./live-scores.js";
import type { NewsItem } from "./news.js";
import { sameTeam } from "./page.js";
import { club, SIDES, type Match as FullMatch } from "./slips.js";

type Match = Pick<Dashboard["predictions"][number], "key" | "code" | "home" | "away" | "kickoff" | "outcome" | "market" | "lightgbm" | "news" | "score" | "over25" | "btts"> & Partial<Pick<FullMatch, "dixonColes" | "table">>;
const hour = 3600_000;
const triple = (p: Record<string, number>) => SIDES.map(s => p[s]!);

function matchAnalyst(m: Match, games: AnalystGame[]) {
  const home = club(m.home), away = club(m.away);
  const hits = games.filter(g => {
    if (g.league !== ESPN_CODE[m.code] || Date.parse(g.kickoff) !== m.kickoff?.getTime()) return false;
    const direct = Math.min(sameTeam(home, g.home), sameTeam(away, g.away));
    return direct >= .5 && direct > Math.min(sameTeam(home, g.away), sameTeam(away, g.home));
  });
  return hits.length === 1 ? hits[0] : undefined;
}

// Count each named absence once. A subsequent confirmed recovery supersedes it.
function unavailable(items: NewsItem[], now: Date) {
  const latest = new Map<string, NewsItem>();
  for (const item of items) {
    if (!item.player || item.certainty !== "confirmed" || item.seenAt > now ||
        !["injury", "suspension", "recovery"].includes(item.category)) continue;
    const prior = latest.get(item.player);
    if (!prior || item.seenAt > prior.seenAt) latest.set(item.player, item);
  }
  return [...latest.values()].filter(n => n.category !== "recovery").length;
}

/** Reuse the dashboard's already loaded consensus and verified results. No new collection. */
export function v3Input(matches: Match[], analyst: Analyst | null, now: Date) {
  const games = analyst && Date.parse(analyst.built) <= +now && +now - Date.parse(analyst.built) <= 6 * hour
    ? Object.values(analyst.games) : [];
  const results = [], upcoming = [];
  for (const m of matches) {
    if (!m.kickoff) continue;
    const kickoff = m.kickoff.toISOString();
    if (m.outcome) {
      if (m.kickoff <= now) {
        const score = m.score?.match(/^(\d+)-(\d+)$/);
        const home = Number(score?.[1]), away = Number(score?.[2]);
        const goals = score ? { over25: Number(home + away > 2), btts: Number(home > 0 && away > 0) } : undefined;
        results.push({ key: m.key, kickoff, result: SIDES.findIndex(s => s === m.outcome), goals });
      }
      continue;
    }
    if (m.kickoff <= now || !m.lightgbm || !m.market || m.market.books < 3 || m.market.observedAt > now ||
        +now - +m.market.observedAt > 36 * hour) continue;
    const g = matchAnalyst(m, games);
    if (!g) continue;
    const missing = (side: "home" | "away") => (g.xi[side].key ?? []).reduce((s, p) => s + (p.missing ? p.impact : 0), 0);
    const xg = (side: "home" | "away") => {
      const t = g.style[side];
      return t.xg_for && t.xg_against ? t.xg_for[0] - t.xg_against[0] : null;
    };
    const h = xg("home"), a = xg("away");
    const news = m.news?.linked.home && m.news.linked.away ? unavailable(m.news.away, now) - unavailable(m.news.home, now) : 0;
    const goals: Partial<Record<"over25" | "btts", number[]>> = {};
    for (const kind of ["over25", "btts"] as const) {
      const model = m[kind], analystP = (g.confirmed ?? g.early)[kind];
      if (model !== null && model > 0 && model < 1 && analystP > 0 && analystP < 1) goals[kind] = [model, analystP];
    }
    const changes = (side: "home" | "away") => {
      const xi = g.xi[side].confirmed;
      return xi ? { in: xi.in.map(([name]) => name), dropped: xi.dropped.map(([name]) => name) } : null;
    };
    const impact = (side: "home" | "away") => (g.xi[side].key ?? []).map(p => ({
      name: p.name, impact: p.impact, missing: Boolean(p.missing),
    }));
    upcoming.push({
      lineupChanges: { home: changes("home"), away: changes("away") },
      playerImpact: { home: impact("home"), away: impact("away") },
      goals,
      espn: g.id, dixon: m.dixonColes ? triple(m.dixonColes) : null,
      blocked: SIDES.map(side => blockers({ match: m as FullMatch, side, model: m.lightgbm![side]!, market: m.market!.probabilities[side] }).length > 0),
      key: m.key, league: m.code, kickoff, model: triple(m.lightgbm), market: triple(m.market.probabilities),
      books: m.market.books, observed: m.market.observedAt.toISOString(), analyst_at: analyst!.built,
      early: g.early.p, analyst: (g.confirmed ?? g.early).p, confirmed: !!g.confirmed,
      absence: missing("away") - missing("home"), news, chances: h !== null && a !== null ? h - a : 0,
    });
  }
  return { at: now.toISOString(), upcoming, results };
}
