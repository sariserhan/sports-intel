-- A settlement cannot be undone, so one source is not enough. Both tables are empty
-- when this runs, so no existing record gains or loses anything.
alter table prediction_settlements add column corroborated_by text not null;
alter table paper_settlements add column corroborated_by text not null;
