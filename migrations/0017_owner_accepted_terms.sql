-- A source whose terms could not be verified may still be used for private
-- research and training when the owner explicitly accepts that risk. This is
-- recorded as its own status, never as "verified", so the registry stays a true
-- account of what was read. Commercial use and redistribution still require
-- verified terms: an owner's acceptance never satisfies them.
alter table source_versions drop constraint source_versions_terms_status_check;
alter table source_versions add constraint source_versions_terms_status_check
  check (terms_status in ('verified', 'unverified', 'unreachable', 'not_applicable', 'owner_accepted'));

alter table source_versions drop constraint research_requires_verified_terms;
alter table source_versions add constraint research_requires_verified_terms
  check (research_use <> 'permitted' or terms_status in ('verified', 'not_applicable', 'owner_accepted'));

alter table source_versions drop constraint ml_requires_verified_terms;
alter table source_versions add constraint ml_requires_verified_terms
  check (ml_use <> 'permitted' or terms_status in ('verified', 'not_applicable', 'owner_accepted'));
