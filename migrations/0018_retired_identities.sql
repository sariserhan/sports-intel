-- LeagueCred's contract is read whole each time. An identity a newer read no longer
-- lists, such as a team id from the sandbox database read before production, gets a
-- snapshot marked retired. It stays on record; "current" means what LeagueCred
-- lists now, so name matching never has to choose between two copies of a club.
create or replace view current_canonical as
  select * from (
    select distinct on (entity_type, entity_id) * from canonical_snapshots
    order by entity_type, entity_id, known_at desc
  ) latest
  where not coalesce((payload->>'retired')::boolean, false);
