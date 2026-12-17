import { readFileSync } from "node:fs";
import { z } from "zod/v4";
import type { Dashboard } from "./data.js";
import type { V4Data } from "./v4.js";

const time = z.iso.datetime({ offset: true });
const number = z.number().finite();
const fraction = number.min(0).max(1);
const id = z.string().min(1).max(180);
const triple = z.tuple([fraction, fraction, fraction]).refine((p) => Math.abs(p[0] + p[1] + p[2] - 1) < 1e-6);
const metric = z.object({
  drawBrier: number.optional(),
  drawPicks: z.int().optional(),
  drawFrequency: fraction.optional(),
  meanDraw: fraction.optional(),
  n: z.int().positive(),
  accuracy: fraction,
  logLoss: number,
  brier: number,
  ece: fraction,
  recall: z.array(fraction.nullable()),
  curve: z.array(z.object({ n: z.int(), expected: fraction, actual: fraction })),
  delta: number.optional(),
  interval: z.tuple([number, number]).optional(),
});
const metrics = z.record(id, metric);
const report = z.object({
  models: metrics.optional(),
  comparison: metrics.optional(),
  leagues: metrics.optional(),
  bands: metrics.optional(),
  trend: metrics.optional(),
  paired: z.record(id, metrics).optional(),
  value: z.object({ bets: number, roi: number.nullable(), closingSamples: number, clv: number.nullable() }).optional(),
});
const point = z.object({
  issuedAt: time,
  probabilities: triple,
  market: triple,
  confirmed: z.boolean(),
  reasons: z.array(id),
});
const components = z.object({
  core: triple,
  lightgbm: triple,
  catboost: triple,
  draw: triple,
  bayes: triple,
  elo: triple,
  Market: triple,
  V3: triple,
  V4: triple.optional(),
  "Dixon-Coles": triple.optional(),
  Pinnacle: triple.optional(),
});
const game = z
  .object({
    id,
    fixtureKey: id,
    league: id,
    competition: id,
    sport: z.literal("soccer"),
    teams: z.tuple([id, id]),
    home: id,
    away: id,
    kickoff: time,
    issuedAt: time,
    confirmed: z.boolean(),
    source: z.literal("V5"),
    status: z.literal("experimental"),
    probabilities: z.object({ V5: triple }),
    confidence: fraction,
    reliability: z.enum(["low", "medium", "high"]),
    agreement: fraction,
    dataCompleteness: fraction,
    uncertainty: fraction,
    abstain: z.boolean(),
    components,
    warnings: z.array(id),
    factors: z.array(id),
    history: z.array(point).min(1),
    market: z.object({
      opening: triple,
      current: triple,
      observedAt: time,
      books: z.int().min(3),
      movement: z.tuple([number, number, number]),
      pinnacle: triple.nullable(),
    }),
  })
  .refine(
    (g) =>
      Date.parse(g.market.observedAt) <= Date.parse(g.issuedAt) &&
      Date.parse(g.issuedAt) < Date.parse(g.kickoff) &&
      g.history.every(
        (p, i) =>
          Date.parse(p.issuedAt) <= Date.parse(g.issuedAt) &&
          (!i || Date.parse(g.history[i - 1]!.issuedAt) < Date.parse(p.issuedAt)),
      ),
  );
const payload = z.object({
  version: z.literal(1),
  model: z.literal("V5"),
  status: z.literal("experimental"),
  generatedAt: time,
  games: z.array(game),
  performance: z.object({ forward: report, replay: report }),
  coverage: z.record(id, z.int().nonnegative()),
  training: z.object({ version: id, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), through: time, seed: z.int() }),
  calibration: z.object({ method: id, validation: z.record(id, number) }),
  correlatedLeagues: z.array(z.tuple([id, id])),
});
const impact = z.object({ name: id, impact: number, missing: z.boolean() });
const changes = z.object({ in: z.array(id), dropped: z.array(id) }).nullable();
const detail = z.object({
  signals: z.record(id, number),
  offers: z.array(
    z.object({
      book: z.enum(["betmgm", "draftkings", "fanduel", "betrivers", "espnbet", "hardrockbet", "ballybet", "betparx"]),
      at: time,
      side: z.enum(["home", "draw", "away"]),
      price: number.gt(1),
      edge: number,
      probability: fraction,
      market: fraction,
      eligible: z.boolean(),
      reasons: z.array(id),
    }),
  ),
  playerImpact: z.object({ home: z.array(impact), away: z.array(impact) }).nullish(),
  lineupChanges: z.object({ home: changes, away: changes }).nullish(),
});
const schema = z.object({ payload, details: z.record(id, detail).default({}) });
export type V5Data = z.infer<typeof schema>;
export const V5_META = { kind: "data:v5", version: 1, status: "experimental" } as const;

export function prepareV5(
  raw: unknown,
  data: Pick<Dashboard, "loadedAt" | "predictions">,
  v4?: V4Data | null,
): V5Data | null {
  const result = schema.safeParse(raw);
  if (!result.success) return null;
  const v = result.data,
    at = Date.parse(v.payload.generatedAt);
  if (at > +data.loadedAt || +data.loadedAt - at > 6 * 3600000 || Date.parse(v.payload.training.through) >= at) return null;
  const matches = new Map(data.predictions.map((m) => [m.key, m]));
  const seen = new Set<string>(),
    keys = new Set<string>();
  for (const g of v.payload.games) {
    const m = matches.get(g.fixtureKey),
      peer = v4?.byKey.get(g.fixtureKey);
    if (
      !m ||
      m.code !== g.league ||
      m.kickoff?.getTime() !== Date.parse(g.kickoff) ||
      m.kickoff <= data.loadedAt ||
      seen.has(g.id) ||
      keys.has(g.fixtureKey) ||
      Date.parse(g.issuedAt) > at ||
      +data.loadedAt - Date.parse(g.issuedAt) > 6 * 3600000 ||
      (peer && (peer.id !== g.id || peer.teams.some((t, i) => t !== g.teams[i]))) ||
      v.details[g.id]?.offers.some((o) => Date.parse(o.at) > Date.parse(g.issuedAt))
    )
      return null;
    seen.add(g.id);
    keys.add(g.fixtureKey);
  }
  return v;
}

export function loadV5(data: Dashboard, v4?: V4Data | null) {
  try {
    return prepareV5(JSON.parse(readFileSync("research/out/v5/site.json", "utf8")), data, v4);
  } catch {
    return null;
  }
}

export function publicV5(v: V5Data, builtAt: string) {
  const { performance, ...fields } = v.payload;
  // Private player information, offers and detailed replay tables stay off the public site.
  return {
    ...fields,
    builtAt,
    outcomes: ["home", "draw", "away"],
    sources: { V5: "experimental" },
    performance: { forward: { models: performance.forward.models }, replay: { models: performance.replay.models } },
  };
}
