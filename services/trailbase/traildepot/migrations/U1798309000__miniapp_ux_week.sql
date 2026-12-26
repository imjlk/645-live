-- Operator-only. No Record API, client writes or automatic start during deployment.
CREATE TABLE ait_lotto_ux_week (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 999999),
  starts_at INTEGER CHECK (starts_at IS NULL OR starts_at BETWEEN 1700000000000 AND 4102444800000),
  mode TEXT NOT NULL CHECK (mode IN ('split','aa')),
  active TEXT NOT NULL CHECK (json_valid(active) AND json_type(active)='array' AND length(active)<=512),
  shipped TEXT NOT NULL CHECK (json_valid(shipped) AND json_type(shipped)='array' AND length(shipped)<=512),
  stopped TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(stopped) AND json_type(stopped)='array' AND length(stopped)<=512)
) STRICT;
INSERT INTO ait_lotto_ux_week (id, revision, starts_at, mode, active, shipped) VALUES (
  1, 1, NULL, 'split',
  '["first_save","compact_home","inline_notification","unread_first","summary_first","next_round","attendance_progress","short_report","result_share","return_ad","web_entry"]',
  '[]'
);

-- The import time of the first published result is distinct from a later correction.
-- Never invent publication times for draws that predate this migration.
CREATE TABLE ait_lotto_ux_draw_publications (
  round INTEGER PRIMARY KEY,
  published_at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER ait_lotto_ux_draw_published AFTER INSERT ON lotto_draw_results
WHEN NOT EXISTS (SELECT 1 FROM ait_lotto_ux_draw_publications WHERE round=NEW.round)
BEGIN
  INSERT INTO ait_lotto_ux_draw_publications(round,published_at)
  VALUES (NEW.round, CAST(unixepoch('subsec') * 1000 AS INTEGER));
END;
