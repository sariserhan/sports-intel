/**
 * Who shows each league in each country, read from Wikipedia's broadcaster lists (CC BY-SA 4.0,
 * credited on the page). ESPN gives only the American channels; these lists give the rest of the
 * world, by season rights rather than by game, so a country's row says who holds the league, not
 * that a given match is on. Copied from Sports Intel (src/dashboard/broadcasters.ts); the fetch at the
 * end is ScoreVane's own, with no database or file.
 */
import { createHash } from "node:crypto";

const API = "https://en.wikipedia.org/w/api.php";

const UEFA = "List of UEFA Champions League, Europa League, Conference League, and Super Cup broadcasters";
/**
 * League code to the article and, where the article holds several rights periods, the section that
 * holds this season's. `home` is the league's own country, read from the season-by-season table of
 * domestic rights (the lists of rights abroad leave it out). The Europa and Conference League table
 * is for 2027-31 only (checked against the article's history on 13 Dec 2026), so it is shown with
 * `from`, as rights that start then.
 */
/**
 * `country`: the league's own country (for "home-club", the one whose channels go by the home club).
 * `layout`: how the section lists the countries. Tables of country and broadcaster (the default),
 * "contracts" (MLS), "home-club" (Portugal), "bullets" ("* Country, Country: Channel, Channel", the NBA
 * and WNBA lists) or "hand" for an article that tells it in prose (the Bundesliga): the countries are
 * written here from the text as it was read, `checked` is a fingerprint of that text, and a change to the
 * section is reported as a fault so the list is read again. `min`: how few countries still count as read.
 */
export type BroadcastPage = {
  page: string; section?: string; home?: { page: string; country: string }; from?: string;
  layout?: "contracts" | "home-club" | "bullets" | "flagged" | "hand" | "infobox"; country?: string; min?: number;
  /**
   * An English article whose infobox "tv" field names the broadcasters in the league's own country
   * (`country`): added first when the list has no row for it. With layout "infobox" it is the whole list.
   */
  tvbox?: string;
  /** The Wikipedia it is read from, when not the English one (tr, es, nl, fr). */
  lang?: string;
  hand?: { checked: string; read: string; countries: [string, string[]][]; sections?: string[] };
};

const EFL = { page: "English Football League", section: "International broadcasters" };

export const BROADCAST_PAGES: Readonly<Record<string, BroadcastPage>> = {
  "eng.1": { page: "List of Premier League overseas broadcasters", home: { page: "List of Premier League broadcasters", country: "United Kingdom" } },
  "esp.1": { page: "List of La Liga broadcasters", home: { page: "List of La Liga broadcasters", country: "Spain" } },
  "ita.1": { page: "List of Serie A broadcasters", home: { page: "List of Serie A broadcasters", country: "Italy" } },
  "uefa.champions": { page: UEFA, section: "2024-27" },
  "uefa.europa": { page: UEFA, section: "UEFA Europa League", from: "2027-28" },
  "uefa.europa.conf": { page: UEFA, section: "UEFA Europa League", from: "2027-28" },
  // MLS has no list by country: its contracts are a worldwide one, Canada's and a few others.
  "usa.1": { page: "Major League Soccer on television", layout: "contracts" },
  // Portugal only, and by the home club: Benfica's home games on its own BTV, Moreirense's on TVI,
  // every other game on Sport TV. Wikipedia lists no rights abroad for the league.
  "por.1": { page: "Primeira Liga", section: "Media coverage", layout: "home-club", country: "Portugal" },
  "fra.1": { page: "Ligue 1", section: "International broadcasters" },
  "fra.2": { page: "Ligue 2", section: "International", min: 1, country: "France", tvbox: "Ligue 2" },
  "eng.2": EFL, "eng.3": EFL, "eng.4": EFL,
  "eng.fa": { page: "FA Cup", section: "International broadcasters" },
  "eng.league_cup": { page: "EFL Cup", section: "International broadcasters" },
  "ger.dfb_pokal": { page: "DFB-Pokal", section: "International" },
  "esp.copa_del_rey": { page: "Copa del Rey", section: "International", min: 1 },
  "ita.coppa_italia": { page: "Coppa Italia", section: "International", min: 1 },
  "sco.1": { page: "Scottish Premiership", section: "International", country: "Scotland", tvbox: "Scottish Premiership" },
  "jpn.1": { page: "J1 League", section: "Outside Japan", country: "Japan", tvbox: "J1 League" },
  "bra.1": { page: "Campeonato Brasileiro Série A", section: "Outside Brazil", min: 1, country: "Brazil", tvbox: "Campeonato Brasileiro Série A" },
  "ksa.1": { page: "Saudi Pro League", section: "Broadcasters", country: "Saudi Arabia", tvbox: "Saudi Pro League" },
  // Only the infobox's "tv" field: the broadcasters at home (and a worldwide deal where it names one).
  "esp.2": { page: "Segunda División", layout: "infobox", country: "Spain" },
  "ita.2": { page: "Serie B", layout: "infobox", country: "Italy" },
  "ger.2": { page: "2. Bundesliga", layout: "infobox", country: "Germany" },
  "ned.2": { page: "Eerste Divisie", layout: "infobox", country: "Netherlands" },
  "sco.2": { page: "Scottish Championship", layout: "infobox", country: "Scotland" },
  "eng.5": { page: "National League (division)", layout: "infobox", country: "United Kingdom" },
  "bel.1": { page: "Belgian Pro League", layout: "infobox", country: "Belgium" },
  "den.1": { page: "Danish Superliga", layout: "infobox", country: "Denmark" },
  "aut.1": { page: "Austrian Football Bundesliga", layout: "infobox", country: "Austria" },
  "nor.1": { page: "Eliteserien", layout: "infobox", country: "Norway" },
  "aus.1": { page: "A-League Men", layout: "infobox", country: "Australia" },
  "rsa.1": { page: "South African Premiership", layout: "infobox", country: "South Africa" },
  // From the league's own Wikipedia where the English one has no list.
  "tur.1": { page: "Süper Lig'in yayın hakları", section: "Yayıncılar", lang: "tr", country: "Turkey" },
  "chi.1": { page: "Liga de Primera", section: "Cobertura televisiva", layout: "flagged", lang: "es", min: 1, country: "Chile" },
  // Each told in prose; the current holders as the section read on 15 Dec 2026.
  "ned.1": { page: "Eredivisie (mannenvoetbal)", section: "Mediarechten", layout: "hand", lang: "nl", country: "Netherlands", hand: { checked: "d3ba4352c5b6", read: "15 Dec 2026", countries: [["Netherlands", ["ESPN", "NPO 1 (highlights)"]]] } },
  "ned.cup": { page: "KNVB Beker", section: "Televisie-uitzendingen", layout: "hand", lang: "nl", country: "Netherlands", hand: { checked: "959a3478b2b9", read: "15 Dec 2026", countries: [["Netherlands", ["ESPN"]]] } },
  "arg.1": { page: "Primera División de Argentina", section: "Televisación", layout: "hand", lang: "es", country: "Argentina", hand: { checked: "61e7e9471b77", read: "15 Dec 2026", countries: [["Argentina", ["ESPN Premium", "TNT Sports Premium", "ESPN", "TNT", "Max"]]] } },
  // US college football abroad, told in the article's UK and Canada sections (Canada's is mostly about
  // Canadian university football; one paragraph covers US games).
  "college-football": { page: "College football on television", section: "UK", layout: "hand", hand: { checked: "256fd75fcdb8", read: "15 Dec 2026", sections: ["UK", "Canada"], countries: [
    ["United Kingdom", ["DAZN", "Sky Sports (Notre Dame games)"]],
    ["Canada", ["TSN", "Big Ten Network", "CBS Sports Network"]],
  ] } },
  "cfl": { page: "Ligue canadienne de football", section: "Diffusion", layout: "hand", lang: "fr", country: "Canada", hand: { checked: "2e142d4ce9b7", read: "15 Dec 2026", countries: [["Canada", ["TSN", "RDS"]], ["United States", ["ESPN"]]] } },
  "swe.1": { page: "Allsvenskan", section: "Current broadcast rights", country: "Sweden" },
  "nfl": { page: "List of current NFL broadcasters", section: "International broadcasters" },
  "mlb": { page: "List of current Major League Baseball broadcasters", section: "International broadcasters" },
  "nhl": { page: "List of current National Hockey League broadcasters", section: "International broadcasters" },
  "nba": { page: "List of current NBA broadcasters", section: "International broadcasters", layout: "bullets" },
  "wnba": { page: "List of current WNBA broadcasters", section: "International broadcasters", layout: "bullets", min: 3 },
  // The article tells the rights abroad in prose, old deals beside current ones; these are the current
  // ones as the section read on 15 Dec 2026 (the US row is left to ESPN's channels when it has them).
  "ger.1": { page: "Bundesliga", section: "Global", layout: "hand", hand: { checked: "390016098187", read: "15 Dec 2026", countries: [
    ["United States", ["USA Network", "Fandango", "Telemundo", "Universo", "Peacock"]],
    ["Canada", ["OneSoccer"]],
    ["United Kingdom", ["Sky Sports", "BBC", "Amazon Prime Video"]],
    ["Ireland", ["Sky Sports", "Amazon Prime Video"]],
    ["Spain", ["DAZN"]],
    ["Indonesia", ["MNC Group"]],
    ["Vietnam", ["TV360"]],
    ["Middle East and North Africa", ["Shahid", "MBC Action"]],
  ] } },
};

/** `home` is the country whose row came from the domestic table; `from` marks rights not yet started. */
/** `byHome`: in that country the channel goes by the home club (club, channel), `other` for every other game. */
export type ByHome = { country: string; clubs: [string, string][]; other: string | null };
export type Coverage = { page: string; revision: number | null; countries: [string, string[]][]; home?: string; from?: string; byHome?: ByHome; hand?: string; lang?: string; also?: string };
export type Broadcasters = { fetched: string; leagues: Record<string, Coverage>; faults: string[] };

/** Text inside the outermost {{...}} that starts at `i`, and where it ends. */
function template(s: string, i: number): { body: string; end: number } {
  let depth = 0;
  for (let j = i; j < s.length - 1; j += 1) {
    if (s[j] === "{" && s[j + 1] === "{") { depth += 1; j += 1; }
    else if (s[j] === "}" && s[j + 1] === "}") { depth -= 1; j += 1; if (!depth) return { body: s.slice(i + 2, j - 1), end: j + 1 }; }
  }
  return { body: s.slice(i + 2), end: s.length };
}

/** Splits on `sep` only outside [[...]] and {{...}}. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, last = 0;
  for (let i = 0; i < s.length; i += 1) {
    const two = s.slice(i, i + 2);
    if (two === "{{" || two === "[[") { depth += 1; i += 1; continue; }
    if (two === "}}" || two === "]]") { depth = Math.max(0, depth - 1); i += 1; continue; }
    if (!depth && s.startsWith(sep, i)) { out.push(s.slice(last, i)); last = i + sep.length; i += sep.length - 1; }
  }
  out.push(s.slice(last));
  return out;
}

const LISTS = /^(flat ?list|plain ?list|ubl|unbulleted list|hlist|bulleted list|nowrap|nobr)$/i;

/** Wikitext of one cell to plain text, with list items and line breaks kept as newlines. */
export function plain(raw: string): string {
  let s = raw
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<small>[\s\S]*?<\/small>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n");
  // Templates: lists and nowrap keep their content, {{ill|Name|...}} keeps its name, the rest go.
  // A list's items can hold templates of their own, so the pass repeats until none are left.
  for (let pass = 0; pass < 6 && s.includes("{{"); pass += 1) {
    let out = "";
    for (let i = 0; i < s.length; ) {
      if (s.startsWith("{{", i)) {
        const { body, end } = template(s, i);
        const [name = "", ...args] = splitTop(body, "|").map((x) => x.trim());
        if (LISTS.test(name)) out += "\n" + args.filter((a) => !/^\w+\s*=/.test(a)).join("\n") + "\n";
        else if (/^(ill|interlanguage link|lang|diller arası bağlantı)$/i.test(name)) out += args[name.toLowerCase() === "lang" ? 1 : 0] ?? "";
        // {{flag|Croatia}} shows the name; {{flagicon|X}} only a flag (the name follows as a link).
        else if (/^(flag|flagcountry|flagu|flag country|bayrakülke|bandera|bandera2)$/i.test(name)) out += countryOf(args[0] ?? "");
        else if (/^[A-Z]{3}$/.test(name) && !args.length) out += CODES[name] ?? "";
        i = end;
      } else { out += s[i]; i += 1; }
    }
    s = out;
  }
  s = s
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\/\/\S+\s+([^\]]*)\]/g, "$1")
    .replace(/'{2,}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
  return s.split("\n").map((l) => l.replace(/^\s*[*#]+\s*/, "").replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

/** A cell's attributes (rowspan, style) and its content, split at the first lone pipe. */
function cell(raw: string): { span: number; wide: number; text: string } {
  const parts = splitTop(raw, "|");
  if (parts.length > 1 && /^\s*(?:[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s|]+)\s*)+$/.test(parts[0]!)) {
    const n = (name: string) => Math.max(1, Math.min(20, Number(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, "i").exec(parts[0]!)?.[1] ?? 1)));
    return { span: n("rowspan"), wide: n("colspan"), text: parts.slice(1).join("|") };
  }
  return { span: 1, wide: 1, text: raw };
}

/** The rows of one {| ... |} table, as cell lists with rowspans filled in. */
export function tableRows(table: string): { header: boolean; cells: string[] }[] {
  const rows: { header: boolean; cells: string[] }[] = [];
  const carry = new Map<number, { text: string; left: number }>();
  for (const block of table.split(/\n\|-[^\n]*/)) {
    const raw: { header: boolean; text: string }[] = [];
    for (const line of block.split("\n")) {
      if (/^\s*\|\}/.test(line) || /^\s*\|\+/.test(line)) continue;
      const m = /^\s*([|!])(.*)$/.exec(line);
      if (m) {
        const header = m[1] === "!";
        const parts = header ? splitTop(m[2]!, "!!").flatMap((p) => splitTop(p, "||")) : splitTop(m[2]!, "||");
        for (const text of parts) raw.push({ header, text });
      } else if (raw.length) raw[raw.length - 1]!.text += "\n" + line;
    }
    if (!raw.length) continue;
    const cells: string[] = [];
    let col = 0;
    const take = () => {
      while (carry.has(col)) { const c = carry.get(col)!; cells.push(c.text); if (--c.left <= 0) carry.delete(col); col += 1; }
    };
    for (const r of raw) {
      take();
      const { span, wide, text } = cell(r.text);
      const t = plain(text);
      // A cell across several columns fills each of them, so later columns keep their place.
      for (let w = 0; w < wide; w += 1) {
        cells.push(t);
        if (span > 1) carry.set(col, { text: t, left: span - 1 });
        col += 1;
      }
    }
    take();
    rows.push({ header: raw.every((r) => r.header), cells });
  }
  return rows;
}

/** The part of an article under a heading, up to the next heading of the same or a higher level. */
export function section(wikitext: string, heading: string): string {
  const re = /^(=+)\s*(.*?)\s*\1\s*$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(wikitext))) {
    if (m[2] !== heading) continue;
    const level = m[1]!.length, start = re.lastIndex;
    let n: RegExpExecArray | null;
    while ((n = re.exec(wikitext))) if (n[1]!.length <= level) return wikitext.slice(start, n.index);
    return wikitext.slice(start);
  }
  return "";
}

const COUNTRY = /^(country|territory|region|countries|territories|market|ülke|país)(\s*\/\s*(region|territory|bölge|región))?$/i;
const WHO = /^(broadcasters?|rights? holders?|channels?|tv|television|yayıncı(lar)?|cadenas?|canal(es)?)$/i;

/** Every country-and-broadcasters pair in the article's tables, merged by country, in page order. */
export function coverage(wikitext: string): [string, string[]][] {
  const by = new Map<string, string[]>();
  for (const m of wikitext.matchAll(/\n\{\|[\s\S]*?\n\|\}/g)) {
    const rows = tableRows(m[0]);
    const head = rows.find((r) => r.header);
    if (!head) continue;
    const pairs: [number, number][] = [];
    head.cells.forEach((h, i) => { if (COUNTRY.test(h) && WHO.test(head.cells[i + 1] ?? "")) pairs.push([i, i + 1]); });
    if (!pairs.length) continue;
    for (const r of rows) {
      if (r === head || (r.header && r.cells.some((c) => COUNTRY.test(c)))) continue;
      for (const [ci, wi] of pairs) {
        const country = countryOf((r.cells[ci] ?? "").split("\n")[0]!.replace(/\s*\(.*?\)\s*$/, "").trim());
        const names = channels((r.cells[wi] ?? "").split("\n").map((x) => x.replace(/\s*[,;]\s*$/, "").trim()));
        if (!country || !names.length || country.length > 40) continue;
        const had = by.get(country) ?? [];
        by.set(country, [...new Set([...had, ...names])]);
      }
    }
  }
  return [...by];
}

/** The FIFA and IOC codes Wikipedia's tables write as templates ({{GER}}), for the countries they list. */
const CODES: Readonly<Record<string, string>> = {
  AFG: "Afghanistan", ALB: "Albania", ALG: "Algeria", AND: "Andorra", ANG: "Angola", ARG: "Argentina", ARM: "Armenia", AUS: "Australia", AUT: "Austria", AZE: "Azerbaijan",
  BAN: "Bangladesh", BEL: "Belgium", BIH: "Bosnia and Herzegovina", BLR: "Belarus", BOL: "Bolivia", BRA: "Brazil", BUL: "Bulgaria", CAN: "Canada", CHI: "Chile", CHN: "China",
  CIV: "Ivory Coast", CMR: "Cameroon", COL: "Colombia", CRC: "Costa Rica", CRO: "Croatia", CYP: "Cyprus", CZE: "Czech Republic", DEN: "Denmark", ECU: "Ecuador", EGY: "Egypt",
  ENG: "England", ESP: "Spain", EST: "Estonia", FIN: "Finland", FRA: "France", GEO: "Georgia", GER: "Germany", GHA: "Ghana", GRE: "Greece", HKG: "Hong Kong",
  HUN: "Hungary", IDN: "Indonesia", INA: "Indonesia", IND: "India", IRL: "Ireland", IRN: "Iran", IRQ: "Iraq", ISL: "Iceland", ISR: "Israel", ITA: "Italy",
  JAM: "Jamaica", JPN: "Japan", KAZ: "Kazakhstan", KEN: "Kenya", KGZ: "Kyrgyzstan", KOR: "South Korea", KSA: "Saudi Arabia", KOS: "Kosovo", LAT: "Latvia", LVA: "Latvia",
  LIE: "Liechtenstein", LTU: "Lithuania", LUX: "Luxembourg", MAC: "Macau", MAR: "Morocco", MAS: "Malaysia", MDA: "Moldova", MEX: "Mexico", MKD: "North Macedonia", MLT: "Malta",
  MNE: "Montenegro", MYA: "Myanmar", NED: "Netherlands", NGA: "Nigeria", NIR: "Northern Ireland", NOR: "Norway", NZL: "New Zealand", PAK: "Pakistan", PAN: "Panama", PAR: "Paraguay",
  PER: "Peru", PHI: "Philippines", POL: "Poland", POR: "Portugal", PUR: "Puerto Rico", QAT: "Qatar", ROU: "Romania", RSA: "South Africa", RUS: "Russia", SCO: "Scotland",
  SEN: "Senegal", SGP: "Singapore", SIN: "Singapore", SLO: "Slovenia", SRB: "Serbia", SUI: "Switzerland", SVK: "Slovakia", SVN: "Slovenia", SWE: "Sweden", THA: "Thailand",
  TJK: "Tajikistan", TPE: "Taiwan", TWN: "Taiwan", TUN: "Tunisia", TUR: "Turkey", UAE: "United Arab Emirates", UKR: "Ukraine", URU: "Uruguay", USA: "United States", UZB: "Uzbekistan",
  VEN: "Venezuela", VIE: "Vietnam", WAL: "Wales", GUA: "Guatemala", HON: "Honduras", SLV: "El Salvador", DOM: "Dominican Republic",
};

/** Country names other Wikipedias write in their own language, as the Watch tab names them. */
const OTHER_NAMES: Readonly<Record<string, string>> = {
  "Meksika": "Mexico", "Almanya": "Germany", "Fransa": "France", "İngiltere": "United Kingdom", "Birleşik Krallık": "United Kingdom", "Hollanda": "Netherlands", "İspanya": "Spain", "İtalya": "Italy", "Amerika Birleşik Devletleri": "United States",
  "Alemania": "Germany", "Francia": "France", "Estados Unidos": "United States", "Reino Unido": "United Kingdom", "Italia": "Italy", "España": "Spain", "México": "Mexico", "Brasil": "Brazil", "Perú": "Peru", "Panamá": "Panama",
};

/** A country as the Watch tab names it: Türkiye and Turkey are one row, a region is called a region. */
function countryOf(name: string): string {
  const n = name.trim();
  if (/^international$/i.test(n)) return "Worldwide";
  if (/^MENA$/i.test(n)) return "Middle East and North Africa";
  if (/^t(ü|u)rkiye$/i.test(n)) return "Turkey";
  if (/^[A-Z]{3}$/.test(n) && CODES[n]) return CODES[n]!;
  return OTHER_NAMES[n] ?? n;
}

/**
 * A list of lines, each "* Country, Country and Country: Channel, Channel and Channel" (the NBA and
 * WNBA lists, under headings by region). Lines with no country under a "Worldwide" heading are deals
 * for the whole world.
 */
export function bullets(wikitext: string): [string, string[]][] {
  const by = new Map<string, string[]>();
  const add = (country: string, names: string[]) => by.set(country, [...new Set([...(by.get(country) ?? []), ...names])]);
  const split = (s: string) => s.split(/\s*,\s*|\s+and\s+|\s*;\s*/).map((x) => x.trim()).filter(Boolean);
  let heading = "";
  for (const line of wikitext.split("\n")) {
    const h = /^(=+)\s*(.*?)\s*\1\s*$/.exec(line);
    if (h) { heading = h[2]!; continue; }
    const m = /^\*(?!\*)\s*(.+)$/.exec(line);
    if (!m) continue;
    const text = plain(m[1]!).replace(/\n/g, " ");
    const colon = text.indexOf(":");
    if (colon < 0) {
      if (/^worldwide$/i.test(heading)) add("Worldwide", channels([text]));
      continue;
    }
    const names = channels(split(text.slice(colon + 1)));
    if (!names.length) continue;
    for (const country of split(text.slice(0, colon))) if (country.length <= 40) add(countryOf(country), names);
  }
  return [...by];
}

/** Labels some lists put between their channels ("* Streaming" over "** Penguin Sports"). */
const LABEL = /^(streaming|regional broadcasters?|free-to-air|pay tv|online|radio|television|tv)$/i;

/**
 * A channel's name without what some lists write after it: which games ("DAZN: Kickoff game, ..."),
 * how ("Vidio (over-the-top)") or a note after a dash. Lines that are only a list's labels, or still
 * read as a sentence, are left out.
 */
export function channels(names: readonly string[]): string[] {
  return [...new Set(names
    .map((n) => n.split(/:\s|\s[–—-]\s/)[0]!.replace(/\s*\([^)]*\)/g, "").replace(/\s*[,;.]\s*$/, "").trim())
    .filter((n) => n && !/^[–—-]+$/.test(n) && !LABEL.test(n) && n.length <= 40))];
}

/**
 * A list where each line is a channel after the flags of the countries it shows the league in:
 * "** {{bandera|CHI}} {{bandera|BOL}} [[TNT (Latinoamérica)|TNT]] (when three or more games are on)".
 */
export function flagged(wikitext: string): [string, string[]][] {
  const by = new Map<string, string[]>();
  for (const line of wikitext.split("\n")) {
    const m = /^\*+\s*((?:\{\{(?:bandera2?|flagicon|bayrakülke)\|[^}]*\}\}\s*)+)(.+)$/i.exec(line.trim());
    if (!m) continue;
    const countries = [...m[1]!.matchAll(/\{\{[^|}]+\|([^|}]+)[^}]*\}\}/g)].map((f) => countryOf(f[1]!.trim()));
    const [name] = channels([plain(m[2]!)]);
    if (!name) continue;
    for (const country of countries) by.set(country, [...new Set([...(by.get(country) ?? []), name])]);
  }
  return [...by];
}

/**
 * The broadcasters an article's infobox names in its "tv" field, by country: lines before any heading
 * are the league's own country; "Domestic", "International" and "Country:" lines start a group. Entries
 * dated to start after this season ("TVNZ (from 2027-28 ...)") or to have ended before it are left out,
 * as are pointers ("List of broadcasters", "See list") and group labels ("LIBRA teams").
 */
export function infoboxTv(wikitext: string, country: string, season: number): [string, string[]][] {
  const m = /\n\s*\|\s*tv\s*=\s*([\s\S]*?)(?=\n\s*\|\s*[\w ]+=|\n\}\})/i.exec(wikitext);
  if (!m) return [];
  const by = new Map<string, string[]>();
  let current = country;
  for (const raw of plain(m[1]!).split("\n")) {
    const text = raw.trim();
    const line = text.replace(/:$/, "").trim();
    if (!line) continue;
    if (/^(domestic|national)$/i.test(line)) { current = country; continue; }
    if (/^(international|worldwide|abroad)$/i.test(line)) { current = "Worldwide"; continue; }
    if (text.endsWith(":")) { current = countryOf(line); continue; }
    if (/^(list of broadcasters|broadcasters|see( list)?|.+ teams)$/i.test(line)) continue;
    const from = /\bfrom (\d{4})/i.exec(line), until = /\buntil (\d{4})/i.exec(line);
    if ((from && Number(from[1]) > season) || (until && Number(until[1]) < season)) continue;
    const names = channels(line.replace(/\s*\([^)]*\)/g, "").replace(/\s*\([^)]*$/, "").split(/\s*&\s*|\s*,\s*/));
    if (names.length) by.set(current, [...new Set([...(by.get(current) ?? []), ...names])]);
  }
  return [...by];
}

/** A short fingerprint of a section's text, to notice when a list written by hand needs reading again. */
export function fingerprint(text: string): string {
  return createHash("sha256").update(plain(text)).digest("hex").slice(0, 12);
}

/** The season a date falls in, by its first year: July 2026 to June 2027 is 2026. */
export const seasonOf = (now: Date) => (now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1);

/**
 * The broadcasters of one season from a table of domestic rights with a row per season or per
 * period ("2026–2027", "2025–2029"): every named cell of the row that covers it, without the
 * match counts.
 */
export function domestic(wikitext: string, season: number): string[] {
  for (const m of wikitext.matchAll(/\n\{\|[\s\S]*?\n\|\}/g)) {
    const rows = tableRows(m[0]);
    if (!/^(seasons?|stagione|temporada)$/i.test(rows[0]?.cells[0] ?? "")) continue;
    for (const r of rows.slice(1)) {
      const y = /(\d{4})\s*[–-]\s*(\d{2,4})/.exec(r.cells[0] ?? "");
      if (!y) continue;
      const start = Number(y[1]), end = y[2]!.length === 2 ? Math.floor(start / 100) * 100 + Number(y[2]) : Number(y[2]);
      if (!(start <= season && season < end)) continue;
      // A column headed by one broadcaster (the Premier League's "Sky") holds its match count.
      const head = rows[0]!.cells;
      const count = (x: string) => /^(at least\s*)?\d/i.test(x);
      const names = r.cells.slice(1).flatMap((c, i) => {
        const h = head[i + 1] ?? "";
        if (count(c.trim())) return c.trim() !== "0" && h && !/total|other|season|free|pay|ppv|view/i.test(h) ? [h] : [];
        return c.split("\n");
      }).map((x) => x.trim()).filter((x) => x && !count(x) && !/^[–—-]+$/.test(x));
      return [...new Set(names)];
    }
  }
  return [];
}

/**
 * An article laid out by contract instead of by country (MLS): the networks of the "Global" and
 * "Canada" tables, and the countries listed under "Rest of the world". The United States is left to
 * ESPN, which lists each game's channel.
 */
export function contracts(wikitext: string): [string, string[]][] {
  const out: [string, string[]][] = [];
  const firstColumn = (text: string) => {
    const t = /\n?\{\|[\s\S]*?\n\|\}/.exec(text);
    return t ? [...new Set(tableRows(t[0]).filter((r) => !r.header).map((r) => r.cells[0]?.split("\n")[0]?.trim() ?? "").filter(Boolean))] : [];
  };
  const world = firstColumn(section(wikitext, "Global"));
  if (world.length) out.push(["Worldwide", world]);
  const canada = firstColumn(section(wikitext, "Canada"));
  if (canada.length) out.push(["Canada", canada]);
  let country: [string, string[]] | null = null;
  for (const line of section(wikitext, "Rest of the world").split("\n")) {
    const c = /^\*(?!\*)\s*(.+)$/.exec(line), n = /^\*\*\s*(.+)$/.exec(line);
    if (c) { country = [plain(c[1]!), []]; out.push(country); }
    else if (n && country) {
      const name = plain(n[1]!).replace(/\s*\(.*$/, "").trim();
      if (name) country[1].push(name);
    }
  }
  return out.filter(([c, names]) => c && names.length);
}

/**
 * A country's list where each line names a channel and whose home games it has: "*[[Benfica TV|BTV]]
 * (SL Benfica home matches)", and one for "every match, excluding ..." (the Primeira Liga article).
 */
export function homeClub(wikitext: string, country: string): ByHome | null {
  const clubs: [string, string][] = [];
  let other: string | null = null;
  for (const line of section(wikitext, country).split("\n")) {
    const m = /^\*\s*(.+?)\s*\(([^)]*)\)\s*$/.exec(line.trim());
    if (!m) continue;
    const channel = plain(m[1]!), note = plain(m[2]!);
    // "every match, excluding X and Y home matches" also ends in "home matches": read it first.
    if (/^(every|all) (match|game)/i.test(note)) { other = channel; continue; }
    const club = /^(.+?)\s+home (?:matches|games)$/i.exec(note);
    if (club) clubs.push([club[1]!.trim(), channel]);
  }
  return clubs.length || other ? { country, clubs, other } : null;
}


/** Reads each article once, in series, and writes the countries for every league that parsed. */
/** Wikipedia asks API clients for a descriptive User-Agent with a way to reach the operator. */
export const USER_AGENT = "ScoreVane/1.0 (https://scorevane.com; contact@scorevane.com)";

/** Every league's coverage, read now. A page that fails is listed in faults and left out. */
export async function fetchBroadcasters({ now = new Date(), fetchImpl = fetch }: { now?: Date; fetchImpl?: typeof fetch } = {}): Promise<Broadcasters> {
  const out: Broadcasters = { fetched: now.toISOString(), leagues: {}, faults: [] };
  const pages = new Map<string, Promise<{ wikitext: string; revision: number | null }>>();
  const read = (page: string, lang = "en") => {
    const key = `${lang}:${page}`;
    if (!pages.has(key)) {
      pages.set(key, (async () => {
        const res = await fetchImpl(`${lang === "en" ? API : `https://${lang}.wikipedia.org/w/api.php`}?action=parse&prop=wikitext%7Crevid&format=json&formatversion=2&redirects=1&page=${encodeURIComponent(page)}`, { headers: { "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
        const r = (await res.json()) as { error?: { info?: string; code?: string }; parse?: { wikitext?: string; revid?: number } };
        if (r.error) throw new Error(String(r.error.info ?? r.error.code));
        return { wikitext: String(r.parse?.wikitext ?? ""), revision: Number(r.parse?.revid) || null };
      })());
    }
    return pages.get(key)!;
  };
  await Promise.all(Object.entries(BROADCAST_PAGES).map(async ([code, { page, section: heading, home, from, layout, min, hand, lang, tvbox, country: own }]) => {
    try {
      const { wikitext, revision } = await read(page, lang);
      const part = hand?.sections ? hand.sections.map((h) => section(wikitext, h)).join("\n") : heading ? section(wikitext, heading) : wikitext;
      const byHome = layout === "home-club" ? homeClub(part, BROADCAST_PAGES[code]!.country!) : null;
      if (layout === "home-club" && !byHome?.other) throw new Error("no channel for every other game");
      let countries: [string, string[]][] = byHome
        ? [[byHome.country, [...byHome.clubs.map(([club, ch]) => `${ch} (${club} home games)`), `${byHome.other} (every other game)`]]]
        : layout === "contracts" ? contracts(part) : layout === "bullets" ? bullets(part) : layout === "flagged" ? flagged(part) : layout === "infobox" ? infoboxTv(wikitext, own!, seasonOf(now)) : layout === "hand" ? hand!.countries : coverage(part);
      if (layout === "hand" && !part.trim()) throw new Error(`no ${heading} section`);
      // Still shown, but the hand-written list is reported until it is checked against the new text.
      if (layout === "hand" && fingerprint(part) !== hand!.checked) out.faults.push(`${code}: ${page} § ${heading} changed since ${hand!.read} (now ${fingerprint(part)}); check the list`);
      if (!byHome && countries.length < (min ?? (layout === "contracts" || layout === "hand" || layout === "infobox" ? 1 : 5))) throw new Error(`only ${countries.length} countries parsed`);
      const entry: Coverage = { page, revision, countries };
      if (byHome) Object.assign(entry, { byHome, home: byHome.country });
      if (from) entry.from = from;
      if (hand) entry.hand = hand.read;
      // The league's own country from the English article's infobox, when the list has no row for it.
      if (tvbox && own && !countries.some(([c]) => c === own)) {
        try {
          const rows = infoboxTv((await read(tvbox)).wikitext, own, seasonOf(now)).filter(([c]) => c === own);
          if (rows.length) {
            countries = [...rows, ...countries];
            entry.countries = countries;
            if (tvbox !== page || (lang && lang !== "en")) entry.also = tvbox;
          }
        } catch (error) { out.faults.push(`${code} tv: ${error instanceof Error ? error.message : String(error)}`); }
      }
      // The league's own country, when its list has it: drawn first, and the page does not say it is missing.
      if (!entry.home && own && countries.some(([c]) => c === own)) entry.home = own;
      if (lang && lang !== "en") entry.lang = lang;
      if (home) {
        // The home country is a bonus: without it the rights abroad still stand.
        try {
          const names = domestic((await read(home.page)).wikitext, seasonOf(now));
          if (names.length) {
            countries = [[home.country, names], ...countries.filter(([c]) => c !== home.country)];
            Object.assign(entry, { countries, home: home.country });
          } else out.faults.push(`${code}: no ${seasonOf(now)} row in ${home.page}`);
        } catch (error) { out.faults.push(`${code} home: ${error instanceof Error ? error.message : String(error)}`); }
      }
      out.leagues[code] = entry;
    } catch (error) {
      out.faults.push(`${code}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
  return out;
}
