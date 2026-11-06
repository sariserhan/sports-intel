import { z } from "zod";

import type { AdapterContext, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { COMPETITION_TO_LEAGUE } from "./catalog.js";
import { PARSER_VERSION, SOURCE_ID, parseOpenfootball, parsePath } from "./parser.js";

const REPO = "openfootball/football.json";

const commitSchema = z.object({ sha: z.string(), commit: z.object({ committer: z.object({ date: z.string() }) }) });
const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string() })),
});

/**
 * Every read is pinned to a commit: a raw URL at a SHA never changes, and the
 * commit date is the earliest moment this repository can show the data existed.
 */
export class OpenfootballAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "openfootball-fixtures";
  readonly parserVersion = PARSER_VERSION;

  constructor(readonly pinnedRef: string) {}

  async plan({ http }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("openfootball needs an HTTP client.");
    const decode = (body: Uint8Array) => JSON.parse(new TextDecoder().decode(body));

    const commit = commitSchema.parse(decode((await http.get(`https://api.github.com/repos/${REPO}/commits/${this.pinnedRef}`)).body));
    const tree = treeSchema.parse(decode((await http.get(`https://api.github.com/repos/${REPO}/git/trees/${commit.sha}?recursive=1`)).body));
    if (tree.truncated) throw new Error("GitHub truncated the tree; refusing to plan from a partial listing.");

    const publishedAt = new Date(commit.commit.committer.date);
    return tree.tree.flatMap((entry) => {
      const path = entry.type === "blob" ? parsePath(entry.path) : null;
      if (!path || !(path.code in COMPETITION_TO_LEAGUE)) return [];
      return [{
        logicalPath: entry.path,
        url: `https://raw.githubusercontent.com/${REPO}/${commit.sha}/${entry.path}`,
        ref: commit.sha,
        publishedAt,
        upstreamContentId: entry.sha,
      }];
    });
  }

  parse(body: Uint8Array, artifact: PlannedArtifact): ParseResult {
    if (!artifact.publishedAt) throw new Error("An openfootball artifact must have a commit date.");
    return parseOpenfootball(body, artifact.logicalPath, artifact.publishedAt);
  }
}
