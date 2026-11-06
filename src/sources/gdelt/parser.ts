import { unzipSync, strFromU8 } from "fflate";
import { z } from "zod";

import { canonicalJson, sha256 } from "../../canonical.js";
import type { ParseResult } from "../../ingest/types.js";

export const SOURCE_ID = "gdelt";
export const PARSER_VERSION = "gdelt-gkg-1";
export const FILTER_VERSION = "football-title-1";

const DOMAIN = 3;
const URL_COLUMN = 4;
const EXTRAS = 26;
const WEB_COLLECTION = "1";

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** GDELT keeps titles HTML-escaped, so "M&#xF6;nchengladbach" must be decoded to match. */
export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return NAMED[body.toLowerCase()] ?? entity;
  });
}

function tag(extras: string, name: string) {
  const start = extras.indexOf(`<${name}>`);
  if (start < 0) return null;
  const end = extras.indexOf(`</${name}>`, start);
  return end < 0 ? null : extras.slice(start + name.length + 2, end);
}

/** GKG writes 20261105093000. Returns ISO, or null if it is not a real time. */
export function gdeltTime(stamp: string | null) {
  const match = stamp ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp) : null;
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export type KeptRow = { publisher: string; url: string; title: string; publishedAt: string | null };

export type FilteredWindow = {
  filterVersion: string;
  dictionaryHash: string;
  window: string;
  upstream: { url: string; sha256: string; bytes: number; rows: number; missing: boolean };
  rows: KeptRow[];
};

export type Dictionary = { pattern: RegExp; officialDomains: ReadonlySet<string>; hash: string };

/**
 * Reduces a 20 MB file to football headlines. The discarded rows are gone, so the
 * filter's version and dictionary are stored with what it kept. Replays reproduce
 * from this output, not from the upstream file.
 */
export function filterGkg(text: string, dictionary: Dictionary, meta: { url: string; sha256: string; bytes: number; window: string }): FilteredWindow {
  const rows: KeptRow[] = [];
  let total = 0;
  for (const line of text.split("\n")) {
    const columns = line.split("\t");
    if (columns.length <= EXTRAS) continue;
    total += 1;
    if (columns[2] !== WEB_COLLECTION) continue;
    const rawTitle = tag(columns[EXTRAS]!, "PAGE_TITLE");
    if (!rawTitle) continue;
    const title = decodeEntities(rawTitle).trim();
    const publisher = columns[DOMAIN]!.toLowerCase();
    if (!dictionary.officialDomains.has(publisher) && !dictionary.pattern.test(title)) continue;
    rows.push({ publisher, url: columns[URL_COLUMN]!, title, publishedAt: gdeltTime(tag(columns[EXTRAS]!, "PAGE_PRECISEPUBTIMESTAMP")) });
  }
  rows.sort((left, right) => left.url.localeCompare(right.url));
  return {
    filterVersion: FILTER_VERSION, dictionaryHash: dictionary.hash, window: meta.window,
    upstream: { url: meta.url, sha256: meta.sha256, bytes: meta.bytes, rows: total, missing: false }, rows,
  };
}

export function emptyWindow(url: string, window: string, dictionaryHash: string): FilteredWindow {
  return { filterVersion: FILTER_VERSION, dictionaryHash, window, upstream: { url, sha256: "", bytes: 0, rows: 0, missing: true }, rows: [] };
}

export function unzipGkg(zip: Uint8Array) {
  const files = unzipSync(zip);
  const name = Object.keys(files).find((entry) => entry.endsWith(".gkg.csv"));
  if (!name) throw new Error("The GKG archive has no .gkg.csv file.");
  return { text: strFromU8(files[name]!), sha256: sha256(zip), bytes: zip.byteLength };
}

const filteredSchema = z.object({
  window: z.string(),
  rows: z.array(z.object({ publisher: z.string(), url: z.string(), title: z.string(), publishedAt: z.string().nullable() })),
}).passthrough();

export function parseFilteredWindow(body: Uint8Array): ParseResult {
  const filtered = filteredSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  return {
    received: filtered.rows.length,
    fixtures: [],
    canonical: [],
    quarantined: [],
    news: filtered.rows.map((row) => ({
      rightsSourceId: SOURCE_ID,
      url: row.url,
      publisher: row.publisher,
      headline: row.title,
      language: null,
      publishedAt: row.publishedAt,
      seenAt: filtered.window,
      raw: row,
    })),
  };
}

export function encodeFiltered(window: FilteredWindow) {
  return new TextEncoder().encode(canonicalJson(window));
}
