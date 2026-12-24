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
