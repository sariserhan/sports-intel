import type { Sql } from "postgres";

import { contentHash } from "../canonical.js";
import { SOURCES, type SourceDefinition } from "./sources.js";

/** Records a new version only when a definition actually changed. */
export async function syncRegistry(sql: Sql, sources: readonly SourceDefinition[] = SOURCES) {
  let added = 0;
  for (const source of sources) {
    const hash = contentHash(source);
    const [latest] = await sql<{ version: number; definition_hash: string }[]>`
      select version, definition_hash from source_versions
      where source_id = ${source.sourceId} order by version desc limit 1`;
    if (latest?.definition_hash === hash) continue;
    await sql`insert into source_versions ${sql({
      source_id: source.sourceId,
      version: (latest?.version ?? 0) + 1,
      definition_hash: hash,
      provider: source.provider,
      kind: source.kind,
      collection: source.collection,
      license_name: source.licenseName,
      license_url: source.licenseUrl,
      terms_url: source.termsUrl,
      terms_status: source.termsStatus,
      terms_checked_on: source.termsCheckedOn,
      evidence: source.evidence,
      identity_join_use: source.identityJoinUse,
      research_use: source.researchUse,
      ml_use: source.mlUse,
      commercial_use: source.commercialUse,
      redistribution_use: source.redistributionUse,
      results_role: source.resultsRole,
      third_party_rights: source.thirdPartyRights,
      endpoints: sql.json(source.endpoints),
      allowed_hosts: sql.array(source.allowedHosts, 25),
      supported_leagues: sql.json(source.supportedLeagues),
      freshness_sla_hours: source.freshnessSlaHours,
      quota: sql.json(source.quota),
      cost_usd_per_request: source.costUsdPerRequest,
      requires_api_key: source.requiresApiKey,
      notes: source.notes,
    } as never)}`;
    added += 1;
  }
  return { added, total: sources.length };
}
