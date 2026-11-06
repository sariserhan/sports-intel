-- Uniqueness across all time meant a mapping could never return to an earlier
-- state: the correction collided with its own past and was dropped. History is
-- append-only; the question is only ever what the latest assertion says.
alter table provider_aliases
  drop constraint provider_aliases_entity_type_source_id_scope_raw_value_stat_key;
create index provider_aliases_lookup_idx on provider_aliases (entity_type, source_id, scope, raw_value, asserted_at desc);
