-- One launch window shared by all clients. A late installation must not backdate exposures.
UPDATE ait_lotto_ux_week
SET starts_at = unixepoch('2026-12-29T00:00:00+09:00') * 1000
WHERE id = 1 AND revision = 1 AND starts_at IS NULL AND mode = 'split'
  AND json_array_length(active) = 11 AND json_array_length(stopped) = 0
  AND unixepoch('now') < unixepoch('2026-12-29T00:00:00+09:00');
