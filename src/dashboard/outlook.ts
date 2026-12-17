import { z } from "zod";

const rules = {
  nfl: [
    "football",
    17,
    16,
    [
      "BUF MIA NE NYJ",
      "BAL CIN CLE PIT",
      "HOU IND JAX TEN",
      "DEN KC LV LAC",
      "DAL NYG PHI WSH",
      "CHI DET GB MIN",
      "ATL CAR NO TB",
      "ARI LAR SEA SF",
    ],
  ],
  nba: ["basketball", 82, 15, []],
  nhl: [
    "hockey",
    84,
    16,
    [
      "BOS BUF DET FLA MTL OTT TB TOR",
      "CAR CBJ NJ NYI NYR PHI PIT WSH",
      "CHI COL DAL MIN NSH STL UTA WPG",
      "ANA CGY EDM LA SJ SEA VAN VGK",
    ],
  ],
  "eng.2": ["soccer", 46, 24, []],
} as const;
type Code = keyof typeof rules;
const entry = z.object({
  team: z.object({ displayName: z.string(), abbreviation: z.string() }),
  stats: z.array(z.object({ name: z.string(), value: z.number().nullish() })),
});
const standings = z.object({
  season: z.object({ year: z.number() }),
  children: z.array(z.object({ standings: z.object({ entries: z.array(entry) }) })),
});
export const trials = 3000;
export function simulate(code: Code, input: unknown, now = new Date()) {
  const { season, children } = standings.parse(input);
  const [, length, count, divisions] = rules[code];
  const soccer = code === "eng.2",
    hockey = code === "nhl";
  const year = now.getUTCFullYear() - (now.getUTCMonth() < 6 ? 1 : 0);
  if (season.year !== year + Number(hockey || code === "nba") || children.length !== (soccer ? 1 : 2) || year < 2026)
    return null;
  const groups = children.map(({ standings: { entries } }) =>
    entries.map(({ team, stats }) => {
      const s = Object.fromEntries(stats.map((t) => [t.name, t.value]));
      const w = s.wins!,
        l = s.losses!,
        ties = s.ties ?? 0,
        ot = s.otLosses ?? 0;
      const played = w + l + ties + ot,
        left = length - played;
      const base = soccer || hockey ? s.points! : w + ties / 2;
      const div = divisions.findIndex((d) => d.split(" ").includes(team.abbreviation));
      if (
        ![w, l, played, left].every((v) => Number.isInteger(v) && v >= 0) ||
        !Number.isFinite(base) ||
        !played ||
        (divisions.length && div < 0)
      )
        throw Error("Incomplete standings");
      const prior = code === "nfl" ? 6 : 12;
      return {
        name: team.displayName,
        div,
        left,
        base,
        p: (w + prior / 2) / (played - ties + prior),
        score: 0,
        lot: 0,
        win: false,
        draw: false,
        qualified: 0,
        first: 0,
        division: 0,
        title: 0,
        playIn: 0,
        wins: 0,
        losses: 0,
        afterWin: 0,
        afterLoss: 0,
      };
    }),
  );
  const all = groups.flat();
  if (
    groups.some(
      (g) => g.length !== count || new Set(g.map((t) => t.div)).size !== (divisions.length ? divisions.length / 2 : 1),
    ) ||
    new Set(all.map((t) => t.name)).size !== all.length ||
    all.every((t) => !t.left)
  )
    return null;
  type Team = (typeof all)[number];
  let seed = 21407;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  function game(a: Team, b: Team, best = 1) {
    const x = a.p * (1 - b.p),
      y = b.p * (1 - a.p);
    let wins = 0;
    for (let i = 0; i < best; i++) if (random() < x / (x + y)) wins++;
    return wins > best / 2 ? a : b;
  }
  function series(a: Team, b: Team) {
    return game(a, b, code === "nfl" || soccer ? 1 : 7);
  }
  function qualify(t: Team) {
    t.qualified++;
    if (t.win) t.afterWin++;
    else if (t.left && !t.draw) t.afterLoss++;
  }
  const order = (a: Team, b: Team) => b.score - a.score || b.lot - a.lot;
  function conference(group: Team[]) {
    const ranked = group.slice().sort(order);
    if (soccer) {
      ranked[0]!.title++;
      ranked.slice(0, 2).forEach(qualify);
      const a = game(ranked[4]!, ranked[7]!),
        b = game(ranked[5]!, ranked[6]!);
      const [high, low] = [a, b].sort(order);
      const winner = game(game(ranked[2]!, low!), game(ranked[3]!, high!));
      qualify(winner);
      return winner;
    }
    const divs = [...new Set(ranked.map((t) => t.div))].map((d) => ranked.filter((t) => t.div === d));
    let seeds = ranked.slice(0, 8);
    if (code === "nba") {
      const [a, b, c, d] = ranked.slice(6, 10) as [Team, Team, Team, Team];
      for (const t of [a, b, c, d]) t.playIn++;
      const seventh = game(a, b);
      seeds = [...ranked.slice(0, 6), seventh, game(seventh === a ? b : a, game(c, d))];
    } else {
      const leaders = divs.map((d) => d[0]!);
      leaders.forEach((t) => t.division++);
      const auto = divs.flatMap((d) => d.slice(0, hockey ? 3 : 1));
      const wild = ranked.filter((t) => !auto.includes(t));
      seeds = hockey
        ? [leaders[0]!, leaders[1]!, divs[1]![1]!, divs[0]![1]!, divs[0]![2]!, divs[1]![2]!, wild[0]!, wild[1]!]
        : [...leaders, ...wild.slice(0, 3)];
    }
    seeds[0]!.first++;
    seeds.forEach(qualify);
    const pair = (i: number) => series(seeds[i]!, seeds[7 - i]!);
    if (code === "nfl") {
      const remaining = [series(seeds[1]!, seeds[6]!), series(seeds[2]!, seeds[5]!), series(seeds[3]!, seeds[4]!)].sort(
        (a, b) => seeds.indexOf(a) - seeds.indexOf(b),
      );
      return series(series(seeds[0]!, remaining[2]!), series(remaining[0]!, remaining[1]!));
    }
    return series(series(pair(0), pair(3)), series(pair(1), pair(2)));
  }
  for (let i = 0; i < trials; i++) {
    for (const t of all) {
      t.score = t.base;
      t.lot = random();
      for (let j = 0; j < t.left; j++) {
        const draw = soccer && random() < 0.25;
        const win = !draw && random() < t.p;
        if (j === 0) {
          t.draw = draw;
          t.win = win;
        }
        if (j === 0 && !draw) {
          if (win) t.wins++;
          else t.losses++;
        }
        t.score += soccer ? (draw ? 1 : win ? 3 : 0) : hockey ? (win ? 2 : random() < 0.22 ? 1 : 0) : Number(win);
      }
    }
    const finals = groups.map(conference);
    if (!soccer) series(finals[0]!, finals[1]!).title++;
  }
  return {
    code,
    season: season.year,
    teams: all
      .map((t) => ({
        name: t.name,
        qualify: t.qualified / trials,
        first: t.first / trials,
        division: t.division / trials,
        playIn: t.playIn / trials,
        title: t.title / trials,
        win: t.wins ? t.afterWin / t.wins : null,
        loss: t.losses ? t.afterLoss / t.losses : null,
      }))
      .sort((a, b) => b.qualify - a.qualify || b.title - a.title),
  };
}
export async function loadOutlook() {
  const field = loadCollege();
  const results = await Promise.all(
    (Object.keys(rules) as Code[]).map(async (code) => {
      try {
        const res = await fetch("https://site.api.espn.com/apis/v2/sports/" + rules[code][0] + "/" + code + "/standings", {
          signal: AbortSignal.timeout(4500),
        });
        if (res.ok) return simulate(code, await res.json());
      } catch {
        /* Missing standings must never interrupt the primary publication. */
      }
      return null;
    }),
  );
  const leagues = results.filter((v) => v !== null);
  const college = await field;
  return leagues.length || college ? { version: 1, trials, leagues, college } : undefined;
}

// Preserve the selection-day bracket. This projection intentionally ignores subsequent games.
export function collegeField(input: unknown, now = new Date()) {
  const ranking = z
    .object({ rankings: z.array(z.object({ type: z.string() }).passthrough()) })
    .parse(input)
    .rankings.find((r) => r.type === "tournament");
  if (!ranking) return undefined;
  const field = z
    .object({
      date: z.string(),
      ranks: z
        .array(
          z.object({
            current: z.number().int(),
            team: z.object({ nickname: z.string() }),
            recordSummary: z.string().regex(/^\d+-\d+$/),
          }),
        )
        .length(12),
    })
    .parse(ranking);
  const age = now.getTime() - Date.parse(field.date);
  if (!(age >= 0 && age <= 55 * 86400000)) return undefined;
  const teams = field.ranks
    .sort((a, b) => a.current - b.current)
    .map((t) => {
      const [w, l] = t.recordSummary.split("-").map(Number);
      return { seed: t.current, name: t.team.nickname, record: t.recordSummary, strength: (w! + 3) / (l! + 3), titles: 0 };
    });
  if (teams.some((t, i) => t.seed !== i + 1)) return undefined;
  let seed = 7127;
  function game(a: number, b: number) {
    seed = (seed * 16807) % 2147483647;
    const x = teams[a - 1]!.strength,
      y = teams[b - 1]!.strength;
    return seed / 2147483647 < x / (x + y) ? a : b;
  }
  for (let i = 0; i < trials; i++) {
    const a = game(game(1, game(8, 9)), game(4, game(5, 12)));
    const b = game(game(2, game(7, 10)), game(3, game(6, 11)));
    teams[game(a, b) - 1]!.titles++;
  }
  return {
    date: field.date,
    teams: teams.map((t) => ({ name: t.name, seed: t.seed, record: t.record, title: t.titles / trials })),
  };
}
async function loadCollege() {
  try {
    const res = await fetch("https://site.api.espn.com/apis/site/v2/sports/football/college-football/rankings", {
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) return collegeField(await res.json());
  } catch {
    return undefined;
  }
}
