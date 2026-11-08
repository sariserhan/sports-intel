import { sha256 } from "../../canonical.js";
import type { AdapterContext, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { COMPETITION_TO_LEAGUE } from "../openfootball/catalog.js";
import { PARSER_VERSION, SOURCE_ID, parseFootballTxt } from "./parser.js";

export { COMPETITION_TO_LEAGUE };

/** Raw hosting only: the REST API's unauthenticated limit is shared on hosted runners. */
export const COUNTRY_FILES: ReadonlyArray<{ repo: string; dir?: string; file: string; code: string }> = [
  { repo: "england", file: "1-premierleague.txt", code: "en.1" },
  { repo: "england", file: "2-championship.txt", code: "en.2" },
  { repo: "deutschland", file: "1-bundesliga.txt", code: "de.1" },
  { repo: "espana", file: "1-liga.txt", code: "es.1" },
  { repo: "italy", file: "1-seriea.txt", code: "it.1" },
  { repo: "europe", dir: "france", file: "fr1.txt", code: "fr.1" },
  { repo: "europe", dir: "turkey", file: "tr1.txt", code: "tr.1" },
  { repo: "europe", dir: "netherlands", file: "nl1.txt", code: "nl.1" },
  { repo: "europe", dir: "portugal", file: "pt1.txt", code: "pt.1" },
  { repo: "europe", dir: "greece", file: "gr1.txt", code: "gr.1" },
  { repo: "europe", dir: "scotland", file: "sco1.txt", code: "sco.1" },
];

export class FootballTxtAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "openfootball-country";
  readonly parserVersion = PARSER_VERSION;
  readonly pinnedRef = null;

  constructor(private readonly seasons: readonly string[]) {}

  async plan({ http }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("Football.TXT needs an HTTP client.");
    const planned: PlannedArtifact[] = [];
    for (const season of this.seasons) {
      for (const { repo, dir, file, code } of COUNTRY_FILES) {
        const path = dir ? `${dir}/${season}_${file}` : `${season}/${file}`;
        const url = `https://raw.githubusercontent.com/openfootball/${repo}/master/${path}`;
        const { body } = await http.get(url, "text/plain");
        planned.push({ logicalPath: `${code}/${season}.txt`, url, ref: `sha256:${sha256(body)}`, publishedAt: null, upstreamContentId: null, inlineBody: body });
      }
    }
    return planned;
  }

  /** The observation date decides "past", and it is stored, so a replay can repeat it. */
  parse(body: Uint8Array, artifact: PlannedArtifact, observedAt?: Date): ParseResult {
    const [code, name] = artifact.logicalPath.split("/") as [string, string];
    const today = (observedAt ?? new Date()).toISOString().slice(0, 10);
    return parseFootballTxt(new TextDecoder().decode(body), { code, seasonLabel: name.replace(".txt", "") }, today);
  }
}
