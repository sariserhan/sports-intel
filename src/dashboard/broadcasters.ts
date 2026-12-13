import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Sql } from "postgres";

import { GuardedHttpClient } from "../ingest/http.js";
import { ledgerDeps } from "../ingest/pipeline.js";
import { getSource } from "../registry/sources.js";

/**
 * Who shows each league in each country, read from Wikipedia's broadcaster lists (CC BY-SA 4.0,
 * credited on the page). ESPN gives only the American channels; these lists give the rest of the
 * world, by season rights rather than by game, so a country's row says who holds the league, not
 * that a given match is on. Writes research/out/broadcasters.json.
 */
export const BROADCASTERS_PATH = "research/out/broadcasters.json";
export const BROADCASTERS_SOURCE_ID = "wikipedia-broadcasters";
const API = "https://en.wikipedia.org/w/api.php";

/**
 * League code to the article and, where the article holds several rights periods, the section that
 * holds this season's. The Europa League's only table is for 2027-31, so it is not read yet.
 */
export const BROADCAST_PAGES: Readonly<Record<string, { page: string; section?: string }>> = {
  "eng.1": { page: "List of Premier League overseas broadcasters" },
  "esp.1": { page: "List of La Liga broadcasters" },
  "ita.1": { page: "List of Serie A broadcasters" },
  "uefa.champions": { page: "List of UEFA Champions League, Europa League, Conference League, and Super Cup broadcasters", section: "2024-27" },
};

export type Coverage = { page: string; revision: number | null; countries: [string, string[]][] };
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
        else if (/^(ill|interlanguage link|lang)$/i.test(name)) out += args[name.toLowerCase() === "lang" ? 1 : 0] ?? "";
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
function cell(raw: string): { span: number; text: string } {
  const parts = splitTop(raw, "|");
  if (parts.length > 1 && /^\s*(?:[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s|]+)\s*)+$/.test(parts[0]!)) {
    const span = Number(/rowspan\s*=\s*["']?(\d+)/i.exec(parts[0]!)?.[1] ?? 1);
    return { span: Math.max(1, span), text: parts.slice(1).join("|") };
  }
  return { span: 1, text: raw };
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
      const { span, text } = cell(r.text);
      const t = plain(text);
      cells.push(t);
      if (span > 1) carry.set(col, { text: t, left: span - 1 });
      col += 1;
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

const COUNTRY = /^(country|territory|region|countries|territories|market)$/i;
const WHO = /^(broadcasters?|rights? holders?|channels?|tv|television)$/i;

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
        const country = (r.cells[ci] ?? "").split("\n")[0]!.replace(/\s*\(.*?\)\s*$/, "").trim();
        const names = (r.cells[wi] ?? "").split("\n").map((x) => x.replace(/\s*[,;]\s*$/, "").trim()).filter((x) => x && x !== "–" && x !== "-");
        if (!country || !names.length || country.length > 40) continue;
        const had = by.get(country) ?? [];
        by.set(country, [...new Set([...had, ...names])]);
      }
    }
  }
  return [...by];
}

const json = (body: Uint8Array) => JSON.parse(new TextDecoder().decode(body)) as Record<string, any>;

/** Reads each article once, in series, and writes the countries for every league that parsed. */
export async function fetchBroadcasters(sql: Sql, { path = BROADCASTERS_PATH, now = new Date(), fetchImpl }: { path?: string; now?: Date; fetchImpl?: typeof fetch } = {}) {
  const [run] = await sql<{ id: string }[]>`insert into ingest_runs (source_id, job, pinned_ref, parser_version) values (${BROADCASTERS_SOURCE_ID}, 'broadcasters', null, 'broadcasters-1') returning id`;
  const http = new GuardedHttpClient(getSource(BROADCASTERS_SOURCE_ID), ledgerDeps(sql, BROADCASTERS_SOURCE_ID, run!.id, fetchImpl ? { fetch: fetchImpl } : {}));
  const previous = loadBroadcasters(path);
  const out: Broadcasters = { fetched: now.toISOString(), leagues: {}, faults: [] };
  const pages = new Map<string, { wikitext: string; revision: number | null }>();
  for (const [code, { page, section: heading }] of Object.entries(BROADCAST_PAGES)) {
    try {
      if (!pages.has(page)) {
        const r = json((await http.get(`${API}?action=parse&prop=wikitext%7Crevid&format=json&formatversion=2&redirects=1&page=${encodeURIComponent(page)}`)).body);
        if (r.error) throw new Error(String(r.error.info ?? r.error.code));
        pages.set(page, { wikitext: String(r.parse?.wikitext ?? ""), revision: Number(r.parse?.revid) || null });
      }
      const { wikitext, revision } = pages.get(page)!;
      const countries = coverage(heading ? section(wikitext, heading) : wikitext);
      if (countries.length < 5) throw new Error(`only ${countries.length} countries parsed`);
      out.leagues[code] = { page, revision, countries };
    } catch (error) {
      out.faults.push(`${code}: ${error instanceof Error ? error.message : String(error)}`);
      // A page that changed shape keeps the last list that parsed, rather than none.
      if (previous?.leagues[code]) out.leagues[code] = previous.leagues[code]!;
    }
  }
  const total = Object.keys(BROADCAST_PAGES).length;
  await sql`insert into ingest_run_outcomes (run_id, status, counts, error)
    values (${run!.id}, ${out.faults.length >= total ? "failed" : out.faults.length ? "partial" : "succeeded"}, ${sql.json({ leagues: Object.keys(out.leagues).length })}, ${out.faults.join(" | ") || null})`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(out));
  return out;
}

export function loadBroadcasters(path = BROADCASTERS_PATH): Broadcasters | null {
  if (!existsSync(path)) return null;
  try {
    const d = JSON.parse(readFileSync(path, "utf8")) as Broadcasters;
    return d && d.leagues && typeof d.leagues === "object" ? d : null;
  } catch {
    return null;
  }
}
