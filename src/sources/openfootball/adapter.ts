import { z } from "zod";

import type { GuardedHttpClient } from "../../ingest/http.js";
import type { AdapterContext, ParseResult, PlannedArtifact, SourceAdapter } from "../../ingest/types.js";
import { getSource } from "../../registry/sources.js";
import { COMPETITION_TO_LEAGUE } from "./catalog.js";
import { PARSER_VERSION, SOURCE_ID, parseOpenfootball, parsePath } from "./parser.js";

const REPO = "openfootball/football.json";
/** Keeps one run inside GitHub's unauthenticated limit; the next run continues. */
const MAX_COMMITS_PER_RUN = 12;

const commitSchema = z.object({ sha: z.string(), commit: z.object({ committer: z.object({ date: z.string() }) }) });
const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string() })),
});

/**
 * Every read is pinned to a commit: a raw URL at a SHA never changes, and the
 * commit date is the earliest moment this repository can show the data existed.
 */
const decode = (body: Uint8Array) => JSON.parse(new TextDecoder().decode(body));

export class OpenfootballAdapter implements SourceAdapter {
  readonly source = getSource(SOURCE_ID);
  readonly job = "openfootball-fixtures";
  readonly parserVersion = PARSER_VERSION;

  constructor(readonly pinnedRef: string) {}

  async plan({ http }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("openfootball needs an HTTP client.");
    return this.planCommit(http, this.pinnedRef);
  }

  protected async planCommit(http: GuardedHttpClient, ref: string): Promise<PlannedArtifact[]> {
    const commit = commitSchema.parse(decode((await http.get(`https://api.github.com/repos/${REPO}/commits/${ref}`)).body));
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

const commitListSchema = z.array(z.object({ sha: z.string() }));

/**
 * Walks every commit since the last one ingested, oldest first, so a missed day
 * loses nothing and each change keeps the date it really appeared. With nothing
 * ingested yet it takes the latest commit alone.
 */
export class OpenfootballCatchUpAdapter extends OpenfootballAdapter {
  constructor() {
    super("master");
  }

  override async plan({ http, sql }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("openfootball needs an HTTP client.");
    const [latest] = await sql<{ ref: string; published: Date }[]>`
      select o.ref, o.source_published_at as published from artifact_observations o
      join source_artifacts a on a.id = o.artifact_id
      where a.source_id = ${SOURCE_ID} and o.source_published_at is not null
      order by o.source_published_at desc limit 1`;
    if (!latest) return this.planCommit(http, this.pinnedRef);

    const listed = commitListSchema.parse(decode((await http.get(
      `https://api.github.com/repos/${REPO}/commits?since=${latest.published.toISOString()}&per_page=100`,
    )).body));
    const pending = listed.map((commit) => commit.sha).filter((sha) => sha !== latest.ref).reverse().slice(0, MAX_COMMITS_PER_RUN);

    const planned: PlannedArtifact[] = [];
    for (const sha of pending) planned.push(...await this.planCommit(http, sha));
    return planned;
  }
}

/**
 * A competition newly added to the catalog has every season in each commit's tree, but the catch-up only
 * reads commits newer than the last one ingested, and upstream can go quiet for months. This reads the
 * last ingested commit once more for the mapped competitions with nothing stored yet (their paths were
 * never observed, so the pipeline's ordering guard lets them in), and plans nothing once they are in.
 */
export class OpenfootballNewCompetitionsAdapter extends OpenfootballAdapter {
  constructor() {
    super("master");
  }

  override async plan({ http, sql }: AdapterContext): Promise<PlannedArtifact[]> {
    if (!http) throw new Error("openfootball needs an HTTP client.");
    const stored = new Set((await sql<{ code: string }[]>`
      select distinct competition_code as code from fixture_snapshots where source_id = ${SOURCE_ID}`).map((row) => row.code));
    const missing = new Set(Object.keys(COMPETITION_TO_LEAGUE).filter((code) => !stored.has(code)));
    if (!missing.size) return [];
    const [latest] = await sql<{ ref: string }[]>`
      select o.ref from artifact_observations o join source_artifacts a on a.id = o.artifact_id
      where a.source_id = ${SOURCE_ID} and o.source_published_at is not null
      order by o.source_published_at desc limit 1`;
    const planned = await this.planCommit(http, latest?.ref ?? this.pinnedRef);
    return planned.filter((p) => missing.has(parsePath(p.logicalPath)?.code ?? ""));
  }
}
