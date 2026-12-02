-- The page is about 2.5 MB of HTML, and Postgres's own compression only applies on
-- disk: every publish, every LeagueCred page view and every backup dump moved it in
-- full, against Neon's monthly transfer limit. New copies are gzipped by the
-- publisher (about a tenth of the size) and LeagueCred unzips them. Older rows keep
-- their text, so each row holds exactly one of the two.
alter table dashboard_snapshots add column html_gz bytea;
alter table dashboard_snapshots alter column html drop not null;
alter table dashboard_snapshots add constraint dashboard_snapshots_one_page check ((html is null) <> (html_gz is null));
