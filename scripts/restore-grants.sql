-- Dumps taken without privileges lose these. The rights boundary depends on them.
grant execute on function usable_results(timestamptz, text) to intel_consumer;
grant execute on function training_results(timestamptz, text, text) to intel_consumer;
grant execute on function usable_news_events(timestamptz, text, text) to intel_consumer;
grant execute on function usable_availability_claims(timestamptz, text, text) to intel_consumer;
grant execute on function usable_odds(timestamptz, text) to intel_consumer;
