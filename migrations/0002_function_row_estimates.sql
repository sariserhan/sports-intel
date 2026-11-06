-- Set-returning functions default to an estimate of 1000 rows, which sends the
-- reconciliation join into a nested loop over the whole fixture history.
alter function fixtures_as_of(timestamptz) rows 100000;
alter function usable_results(timestamptz, text) rows 50000;
