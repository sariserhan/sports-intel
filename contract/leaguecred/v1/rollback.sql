-- Removes contract v1 completely. Touches no LeagueCred table.
begin;
drop schema if exists intel_contract_v1 cascade;
drop role if exists sports_intel_reader;
commit;
