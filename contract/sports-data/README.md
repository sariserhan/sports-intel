# Sports data v1

The private dashboard imports the competition catalog here. ScoreVane vendors the
TypeScript readers and catalog together using its scripts/sync-sports-data.mjs
script (add --check to compare without writing). Edit v1 first and test both
checkouts. No credentials, stored payloads or private database access belong here.

These modules execute in the importing process. Sharing code does not proxy
HTTP, share a cache across deployments, or grant rights to upstream data.
The existing research jobs, identity contract and legacy admin routes are separate.
The display catalog does not expand the model training set. Do not schedule
a second polling job for these adapters.

## Optional private HTTP transport

Run `pnpm exec tsx src/serve-feed.ts` from the Sports Intel checkout with a
random 32-byte hex SPORTS_INTEL_FEED_TOKEN in the server environment. The
listener is loopback-only (PORT defaults to 4311). Use a private HTTPS ingress
with authorization header redaction and rate limits before enabling a remote
consumer. Do not expose the dashboard or forward arbitrary URLs. This is an
on-demand relay, not a new data license or a shared cache.

On the ScoreVane server set SPORTS_INTEL_FEED_ORIGIN (HTTPS origin without
trailing slash, or http://127.0.0.1:4311 locally) and the same secret token.
With either variable configured, failed requests never fall back to direct
access. With both absent the existing direct transport remains active.
Verify health, a scoreboard and a match before promoting. Existing caches may
serve previously collected data until expiry. This does not change historical
research, links, or the separate Wikipedia and Wikidata sources.
