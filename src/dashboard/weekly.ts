import { existsSync, readFileSync } from "node:fs";

/**
 * The weekly picks built by research/weekly.py: every priced market of the week's games across
 * football and the American sports, with two slips per sport and two across all of them. This
 * file only reads and draws what the Python builder wrote; nothing here changes a chance.
 */
export const WEEKLY_PATH = "research/out/weekly.json";

export type WeeklyLeg = {
  id: string; sport: string; competition: string; kickoff: string; home: string; away: string;
  market: "winner" | "double_chance" | "handicap" | "total"; side: string; line: number | null; pick: string;
  price: number; priced_chance: number; chance: number; held_because: string[]; market_usable: boolean; market_note: string | null;
};
export type WeeklySlip = {
  legs: number; combined_price: number; chance_all_win: number; expected_return: number;
  by_competition: Record<string, number>; by_market: Record<string, number>; picks: WeeklyLeg[];
};
export type WeeklyRow = {
  id: string; sport: string; competition: string; kind?: string; kickoff: string; home: string; away: string;
  form?: { home: string | null; away: string | null } | null; key_out?: { home: string[]; away: string[] } | null;
  can_go_to_extra_time?: boolean | null; legs: WeeklyLeg[];
};
export type WeeklyTab = {
  title: string; games: number; unpriced: number; candidates: number;
  slips: { ten: WeeklySlip | null; long: WeeklySlip | null; by_size: Record<string, number> }; rows: WeeklyRow[];
};
export type MarketVerdict = { name: string; usable: boolean; n: number; priced?: number; won?: number; gap?: number; why?: string | null };
export type Weekly = {
  built: string; window: [string, string]; target: number;
  rules: { min_leg: number; min_price?: number; cap_mix: number; cap_sport: number; max_legs: number; long_share: number };
  markets: Record<string, MarketVerdict>; tabs: Record<string, WeeklyTab>;
};

/** The saved weekly picks, or null when the builder has not run or wrote something unreadable. */
export function loadWeekly(path = WEEKLY_PATH): Weekly | null {
  if (!existsSync(path)) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8")) as Weekly;
    return data && typeof data === "object" && data.tabs ? data : null;
  } catch {
    return null;
  }
}

const e = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);
const whole = (value: number) => `${Math.round(value * 100)}%`;
const exact = (value: number) => `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;
const times = (value: number) => `${Number.isInteger(value) || value >= 100 ? value.toFixed(0) : value.toFixed(value >= 10 ? 1 : 2)}×`;
const clock = (value: string) => new Date(value).toISOString().slice(11, 16);
const day = (value: string) => new Date(value).toISOString().slice(0, 10);
const dayName = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const shortDate = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const info = (tip: string) => `<span class="info" tabindex="0" role="note" aria-label="${e(tip)}" data-tip="${e(tip)}">?</span>`;

/** "1 in 11": how often a slip with this chance comes in, the easiest way to read a small chance. */
export const oneIn = (chance: number) => (chance <= 0 ? "never" : chance >= 0.5 ? `${whole(chance)} of weeks` : `1 week in ${Math.round(1 / chance)}`);

const SPORT_NAMES: Record<string, string> = { soccer: "Football", basketball: "Basketball", hockey: "Ice hockey", football: "American football", baseball: "Baseball" };
const MARKET_NAMES: Record<WeeklyLeg["market"], string> = { winner: "Winner", double_chance: "Double chance", handicap: "Handicap", total: "Total" };
const COMPETITIONS: Record<string, string> = {
  "eng.1": "Premier League", "eng.2": "Championship", "eng.3": "League One", "eng.4": "League Two", "eng.5": "National League",
  "esp.1": "LaLiga", "esp.2": "LaLiga 2", "ita.1": "Serie A", "ita.2": "Serie B", "ger.1": "Bundesliga", "ger.2": "2. Bundesliga",
  "fra.1": "Ligue 1", "ned.1": "Eredivisie", "por.1": "Primeira Liga", "tur.1": "Süper Lig", "sco.1": "Scottish Premiership",
  "bel.1": "Belgian Pro League", "aut.1": "Austrian Bundesliga", "den.1": "Danish Superliga", "gre.1": "Greek Super League",
  "ksa.1": "Saudi Pro League", "bra.1": "Brasileirão", "usa.1": "MLS",
  "uefa.champions": "Champions League", "uefa.europa": "Europa League", "uefa.europa.conf": "Conference League", "uefa.nations": "Nations League",
  "eng.fa": "FA Cup", "eng.league_cup": "League Cup", "esp.copa_del_rey": "Copa del Rey", "ita.coppa_italia": "Coppa Italia",
  "ger.dfb_pokal": "DFB-Pokal", "fra.coupe_de_france": "Coupe de France", "ned.cup": "KNVB Cup", "por.taca.portugal": "Taça de Portugal",
  "sco.tennents": "Scottish Cup", "sco.cis": "Scottish League Cup", "ksa.kings.cup": "King's Cup",
  nba: "NBA", wnba: "WNBA", "mens-college-basketball": "College basketball", "womens-college-basketball": "Women's college basketball",
  nhl: "NHL", nfl: "NFL", "college-football": "College football", cfl: "CFL", ufl: "UFL", mlb: "MLB",
};
export const competition = (code: string) => COMPETITIONS[code] ?? code;

/** Low, medium or high by the slip's chance, in the dashboard's existing risk colours. */
const risk = (chance: number): readonly [string, string] => (chance >= 0.25 ? ["low", "Lower risk"] : chance >= 0.08 ? ["medium", "Medium risk"] : ["high", "High risk"]);

function legLine(leg: WeeklyLeg) {
  return `<div class="leg-row"><div><span class="pick">${e(leg.pick)}</span> <span class="mkt">${e(MARKET_NAMES[leg.market])}</span>
      <div class="leg-match">${e(leg.home)} v ${e(leg.away)}</div>
      <div class="muted small">${e(dayName(day(leg.kickoff)).slice(0, 3))} ${e(clock(leg.kickoff))} UTC · ${e(competition(leg.competition))}</div></div>
    <div class="leg-chance"><span tabindex="0" data-tip="${e(`Bookmakers' chance without their margin ${exact(leg.priced_chance)}, moved to ${exact(leg.chance)} by how often legs like this won before`)}">${whole(leg.chance)}</span><span class="muted small">@ ${leg.price.toFixed(2)}</span></div></div>`;
}

function slipCard(title: string, rule: string, slip: WeeklySlip | null, emptyText: string, target: number) {
  if (!slip) return `<article class="slip"><div class="slip-head"><h3>${e(title)}</h3>${info(rule)}</div><p class="muted">${e(emptyText)}</p></article>`;
  const [level, label] = risk(slip.chance_all_win);
  const sports = [...new Set(slip.picks.map((leg) => leg.sport))];
  return `<article class="slip"><div class="slip-head"><h3>${e(title)}</h3>${info(rule)}<span class="risk ${level}">${e(label)}</span></div>
    <div class="hero"><span class="hero-value">${exact(slip.chance_all_win)}</span><span class="hero-label">chance all ${slip.legs} win · ${e(oneIn(slip.chance_all_win))}</span></div>
    <div class="hero-sub">Pays <b>${times(slip.combined_price)}</b> (target ${times(target)}) · returns ${slip.expected_return.toFixed(2)} per 1 staked on average ${info("Each leg's chance times its price, multiplied over the slip. Below 1 means that over many weeks a slip like this loses money: the bookmakers' margin is paid on every leg.")}</div>
    ${sports.length > 1 ? `<div class="chips">${sports.map((sport) => `<span class="chip">${e(SPORT_NAMES[sport] ?? sport)} ${slip.picks.filter((leg) => leg.sport === sport).length}</span>`).join("")}</div>` : ""}
    <ul class="legs">${slip.picks.map((leg) => `<li>${legLine(leg)}</li>`).join("")}</ul></article>`;
}

/** How the slip's chance falls as legs are added: the reason the long slip stops where it does. */
function sizeStrip(bySize: Record<string, number>) {
  const sizes = Object.entries(bySize).map(([n, chance]) => [Number(n), chance] as const).sort((a, b) => a[0] - b[0]);
  if (sizes.length < 2) return "";
  const top = Math.max(...sizes.map(([, chance]) => chance));
  return `<div class="sizes" role="img" aria-label="Chance of a 10× slip by number of legs">${sizes.map(([n, chance]) =>
    `<span class="size" tabindex="0" data-tip="${e(`${n} legs: ${exact(chance)} that all win`)}"><span class="size-bar" style="height:${Math.max((chance / top) * 100, 3).toFixed(0)}%"></span><span class="size-n">${n}</span></span>`).join("")}</div>
    <div class="muted small">Chance every leg wins, by number of legs. Each leg pays the bookmakers' margin, so past a point more legs only lower the chance.</div>`;
}

function formText(form?: string | null) {
  if (!form) return `<span class="muted">–</span>`;
  return `<span class="wl">${[...form].map((r) => `<i class="r${r}">${e(r)}</i>`).join("")}</span>`;
}

function rowHtml(row: WeeklyRow, minLeg: number, minPrice = 0) {
  const [best, ...rest] = row.legs;
  if (!best) return "";
  const usable = (leg: WeeklyLeg) => leg.market_usable && leg.held_because.length === 0 && leg.chance >= minLeg && leg.price >= minPrice;
  const status = best.held_because.length ? `<span class="badge warning" tabindex="0" data-tip="${e(best.held_because.join("; "))}">! Held back</span>`
    : !best.market_usable ? `<span class="badge neutral" tabindex="0" data-tip="${e(best.market_note ?? "Not tested")}">• Untested market</span>`
    : best.chance < minLeg ? `<span class="badge neutral">• Below ${whole(minLeg)}</span>`
    : best.price < minPrice ? `<span class="badge neutral" tabindex="0" data-tip="Pays too little to be worth a place on a slip">• Price under ${minPrice.toFixed(2)}</span>` : `<span class="badge good">✓ On the list</span>`;
  const keyOut = [...(row.key_out?.home ?? []), ...(row.key_out?.away ?? [])];
  const notes = [keyOut.length ? `Out: ${keyOut.join(", ")}` : "", row.can_go_to_extra_time ? "Can go to extra time; winner settles on 90 minutes" : ""].filter(Boolean);
  return `<tr><td class="time">${e(clock(row.kickoff))}</td>
    <td class="match"><div class="team">${e(row.home)} <span class="muted">v</span> ${e(row.away)}</div><div class="muted small">${e(competition(row.competition))}${row.form ? ` · ${formText(row.form.home)} v ${formText(row.form.away)}` : ""}</div>${notes.length ? `<div class="muted small">${e(notes.join(" · "))}</div>` : ""}</td>
    <td><span class="pick">${e(best.pick)}</span><div class="muted small">${e(MARKET_NAMES[best.market])}</div></td>
    <td class="n"><b>${whole(best.chance)}</b></td><td class="n">${best.price.toFixed(2)}</td>
    <td>${status}${best.held_because.length ? `<div class="muted small">${e(best.held_because.join("; "))}</div>` : ""}</td>
    <td class="others">${rest.slice(0, 3).map((leg) => `<span class="chip${usable(leg) ? "" : " dim"}" tabindex="0" data-tip="${e(`${MARKET_NAMES[leg.market]}: ${leg.pick} at ${leg.price.toFixed(2)}${leg.held_because.length ? `. Held: ${leg.held_because.join("; ")}` : ""}${leg.market_usable ? "" : `. ${leg.market_note ?? "Untested market"}`}`)}">${e(leg.pick)} ${whole(leg.chance)}</span>`).join("")}</td></tr>`;
}

function marketsCard(weekly: Weekly, sports: string[] | null) {
  const rows = Object.entries(weekly.markets).filter(([key]) => !sports || sports.includes(key.split("/")[0]!));
  if (!rows.length) return "";
  return `<details class="card markets"><summary>Which markets may go on a slip, and why ${info("Every settled leg at 50% or more from both collected seasons, by sport and market. A market may go on a slip only with enough settled legs and no sign that its legs won less often than priced.")}</summary>
    <div class="scroll"><table><thead><tr><th>Sport</th><th>Market</th><th class="n">Settled legs</th><th class="n">Priced</th><th class="n">Won</th><th>Verdict</th></tr></thead><tbody>
    ${rows.map(([key, v]) => `<tr><td>${e(SPORT_NAMES[key.split("/")[0]!] ?? key)}</td><td>${e(v.name)}</td><td class="n">${e(v.n)}</td><td class="n">${v.priced === undefined ? "–" : exact(v.priced)}</td><td class="n">${v.won === undefined ? "–" : exact(v.won)}</td>
      <td>${v.usable ? `<span class="badge good">✓ Usable</span>` : `<span class="badge neutral" tabindex="0" data-tip="${e(v.why ?? "")}">• Not used</span>`}</td></tr>`).join("")}
    </tbody></table></div></details>`;
}

const SPORTS_OF: Record<string, string[] | null> = { mix: null, soccer: ["soccer"], basketball: ["basketball"], hockey: ["hockey"], football: ["football"], baseball: ["baseball"] };

function tabBody(key: string, tab: WeeklyTab, weekly: Weekly) {
  const { rules, target } = weekly;
  const cap = key === "mix" ? rules.cap_mix : rules.cap_sport;
  const rule = `Every leg: its market passed the history test, it passed the side's checks, and its chance is at least ${whole(rules.min_leg)}${rules.min_price ? ` and it pays at least ${rules.min_price.toFixed(2)}` : ""}. One leg per game, at most ${cap} per competition.`;
  const ten = slipCard(`${times(target)} slip`, `The slip of up to ${rules.max_legs} legs that pays at least ${times(target)} with the highest chance that every leg wins. ${rule}`, tab.slips.ten,
    `No set of legs that passed every check pays ${times(target)} yet. More games get prices closer to kickoff.`, target);
  const long = slipCard("Long slip", `As many legs as possible, up to ${rules.max_legs}, still paying at least ${times(target)} and keeping at least ${whole(rules.long_share)} of the ${times(target)} slip's chance. ${rule}`, tab.slips.long,
    tab.slips.ten ? `Adding legs to the ${times(target)} slip would cost more than ${whole(1 - rules.long_share)} of its chance, so there is no longer slip worth having.` : "Needs a 10× slip first.", target);
  const days = new Map<string, WeeklyRow[]>();
  const minPrice = rules.min_price ?? 0;
  const onList = (leg: WeeklyLeg) => leg.market_usable && leg.held_because.length === 0 && leg.chance >= rules.min_leg && leg.price >= minPrice;
  // All sports lists only games with a leg on the list; each sport's own tab lists every game.
  const rows = key === "mix" ? tab.rows.filter((row) => row.legs.some(onList)) : tab.rows;
  for (const row of rows) days.set(day(row.kickoff), [...(days.get(day(row.kickoff)) ?? []), row]);
  const table = days.size === 0 ? `<p class="empty">No priced game with a leg at 55% or more in this window.</p>` : [...days].map(([date, rows]) => `<div class="day"><h3>${e(dayName(date))}</h3><div class="scroll"><table class="matches weekly"><thead><tr><th>UTC</th><th>Match</th><th>Best pick</th><th class="n">Chance</th><th class="n">Price</th><th>Status</th><th>Other markets</th></tr></thead><tbody>
    ${rows.map((row) => rowHtml(row, rules.min_leg, minPrice)).join("")}</tbody></table></div></div>`).join("");
  return `<p class="intro">${e(shortDate(weekly.window[0]))} to ${e(shortDate(weekly.window[1]))} · ${e(tab.games)} games priced${tab.unpriced ? `, ${e(tab.unpriced)} not yet` : ""} · ${e(tab.candidates)} legs passed every check ${info("Chances start from the bookmakers' prices without their margin, then move toward how often legs of that sport, market and size won in the last two seasons. Picks are held back when the side they back is cold, on a losing run, meets a side on a winning run, or misses a key player. Nothing here is a promise or advice.")}</p>
    <div class="slips">${ten}${long}</div>${tab.slips.ten ? sizeStrip(tab.slips.by_size) : ""}
    <h2 class="games-head">${key === "mix" ? "Games with a leg on the list" : "Games"}</h2>${table}${marketsCard(weekly, SPORTS_OF[key] ?? null)}`;
}

/** The Picks tab: one button per sport that has games this week, All sports first. */
export function renderWeekly(weekly: Weekly | null) {
  if (!weekly) return `<p class="empty">No weekly picks yet. research/weekly.py writes them; the daily run builds them before saving this page.</p>`;
  const keys = ["mix", "soccer", "basketball", "hockey", "football", "baseball"].filter((key) => weekly.tabs[key]);
  return `<div class="sport-tabs" role="group" aria-label="Sport">${keys.map((key, index) => `<button type="button" class="sport-tab" data-sport="${key}" aria-pressed="${index === 0}">${e(weekly.tabs[key]!.title)}</button>`).join("")}</div>
    <div class="muted small built">Built ${e(weekly.built.slice(0, 16).replace("T", " "))} UTC</div>
    ${keys.map((key, index) => `<section class="sport-panel" data-sport="${key}"${index === 0 ? "" : " hidden"}>${tabBody(key, weekly.tabs[key]!, weekly)}</section>`).join("")}`;
}

export const WEEKLY_STYLE = `
.sport-panel .slips{grid-template-columns:repeat(auto-fit,minmax(320px,1fr))}
.sport-tabs{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}.sport-tab{padding:6px 13px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);font-size:14px;font-weight:600;color:var(--text2)}.sport-tab[aria-pressed=true]{background:var(--text);color:var(--surface);border-color:var(--text)}
.built{margin:0 0 14px}.games-head{margin-top:26px}
.mkt{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--text3)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.chip{display:inline-block;font-size:12px;padding:2px 8px;border-radius:999px;background:var(--neutral-bg);color:var(--text2);margin:2px 4px 2px 0;white-space:nowrap}.chip.dim{opacity:.55}
.sizes{display:flex;align-items:flex-end;gap:3px;height:70px;margin:18px 0 4px;max-width:640px}.size{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;min-width:12px}.size-bar{display:block;width:100%;background:var(--series);border-radius:3px 3px 0 0}.size-n{font-size:10px;color:var(--text3);margin-top:2px}
.weekly td.others{max-width:280px}.wl i{font-style:normal;font-size:11px;font-weight:700;margin-right:1px}.wl .rW{color:var(--win)}.wl .rL{color:var(--loss)}.wl .rD,.wl .rT{color:var(--drawn)}
.card.markets{margin-top:22px}.card.markets summary{font-weight:600;display:flex;gap:8px;align-items:center;width:auto}
.empty{color:var(--text3)}
`;

export const WEEKLY_SCRIPT = `
const sportTabs=[...document.querySelectorAll(".sport-tab")];
const openSport=(id)=>{sportTabs.forEach((tab)=>tab.setAttribute("aria-pressed",tab.dataset.sport===id));document.querySelectorAll(".sport-panel").forEach((panel)=>{panel.hidden=panel.dataset.sport!==id});try{localStorage.setItem("sport",id)}catch{}};
sportTabs.forEach((tab)=>tab.addEventListener("click",()=>openSport(tab.dataset.sport)));
try{const saved=localStorage.getItem("sport");if(saved&&sportTabs.some((tab)=>tab.dataset.sport===saved))openSport(saved)}catch{}
`;
