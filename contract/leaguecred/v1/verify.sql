-- Run as sports_intel_reader. Every row must say ok = true.
select 'contract version' as check_name, contract_version like '1.%' as ok from intel_contract_v1.meta
union all select 'session is read-only', current_setting('transaction_read_only') = 'on'
union all select 'no privilege on any public table', not exists (
  select 1 from pg_tables where schemaname = 'public'
    and has_table_privilege(current_user, format('%I.%I', schemaname, tablename), 'select,insert,update,delete,truncate'))
union all select 'not a superuser', not (select rolsuper from pg_roles where rolname = current_user);
