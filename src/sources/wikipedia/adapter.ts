import { z } from "zod";

import { canonicalJson } from "../../canonical.js";
import type { AdapterContext, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { PARSER_VERSION, SOURCE_ID, type WikiPage, type WikiRevision, parseMatrix } from "./parser.js";

/** Some seasons keep the matrix in a table template, not the article. */
export const WIKI_PAGES: readonly WikiPage[] = [
  { code: "en.1", seasonLabel: "2026-27", title: "2026–27 Premier League" },
  { code: "es.1", seasonLabel: "2026-27", title: "Template:2026–27 La Liga table" },
  { code: "it.1", seasonLabel: "2026-27", title: "2026–27 Serie A" },
  { code: "de.1", seasonLabel: "2026-27", title: "Template:2026–27 Bundesliga table" },
  { code: "fr.1", seasonLabel: "2026-27", title: "Template:2026–27 Ligue 1 table" },
  { code: "tr.1", seasonLabel: "2026-27", title: "2026–27 Süper Lig" },
  // openfootball stopped mid-way through this season, so the rating history needs it.
  { code: "tr.1", seasonLabel: "2025-26", title: "2025–26 Süper Lig" },
  { code: "nl.1", seasonLabel: "2026-27", title: "2026–27 Eredivisie" },
  { code: "pt.1", seasonLabel: "2026-27", title: "2026–27 Primeira Liga" },
  { code: "gr.1", seasonLabel: "2026-27", title: "2026–27 Super League Greece" },
  // As with Turkey, openfootball stopped part-way through, so ratings need the rest of it.
  { code: "gr.1", seasonLabel: "2025-26", title: "2025–26 Super League Greece" },
];

const responseSchema = z.object({
  query: z.object({
    pages: z.array(z.object({
      title: z.string(),
      revisions: z.array(z.object({ revid: z.number(), timestamp: z.string(), slots: z.object({ main: z.object({ content: z.string() }) }) })).length(1),
    })).length(1),
  }),
});

export class WikipediaResultsAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "wikipedia-results";
  readonly parserVersion = PARSER_VERSION;
  readonly pinnedRef = null;

  async plan({ http }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("Wikipedia needs an HTTP client.");
    const planned: PlannedArtifact[] = [];
    for (const page of WIKI_PAGES) {
      const url = `https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=ids%7Ctimestamp%7Ccontent&rvslots=main&format=json&formatversion=2&titles=${encodeURIComponent(page.title)}`;
      const body = (await http.get(url)).body;
      const [found] = responseSchema.parse(JSON.parse(new TextDecoder().decode(body))).query.pages;
      const [revision] = found!.revisions;
      const stored: WikiRevision = { title: found!.title, revid: revision!.revid, timestamp: revision!.timestamp, content: revision!.slots.main.content };
      planned.push({
        logicalPath: `${page.code}/${page.seasonLabel}.json`,
        url: `https://en.wikipedia.org/w/index.php?oldid=${stored.revid}`,
        // The parser is part of the ref, so a fixed parser re-reads a revision it has seen.
        ref: `rev:${stored.revid}:${PARSER_VERSION}`,
        publishedAt: new Date(stored.timestamp),
        upstreamContentId: String(stored.revid),
        inlineBody: new TextEncoder().encode(canonicalJson(stored)),
      });
    }
    return planned;
  }

  parse(body: Uint8Array, artifact: PlannedArtifact): ParseResult {
    const [code, name] = artifact.logicalPath.split("/") as [string, string];
    const seasonLabel = name.replace(".json", "");
    const page = WIKI_PAGES.find((candidate) => candidate.code === code && candidate.seasonLabel === seasonLabel);
    if (!page) throw new Error(`No Wikipedia page is mapped to ${artifact.logicalPath}.`);
    return parseMatrix(JSON.parse(new TextDecoder().decode(body)) as WikiRevision, page);
  }
}
