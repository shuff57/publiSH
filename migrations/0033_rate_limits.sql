-- Per-key fixed-window counters for lib/rate-limit.ts (login, register, contact, ...).
-- key is "<policy>:<client ip>" (login also has "<policy>:<email>"). window_start is epoch
-- seconds. Stale rows are removed by the daily retention purge.
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start ON rate_limits(window_start);
