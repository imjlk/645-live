-- Withdraw only the unstarted reservation from U1798309100. Publishing the
-- app, not installing the server or opening a review build, gates the week.
UPDATE ait_lotto_ux_week
SET starts_at = NULL
WHERE id = 1 AND revision = 1 AND mode = 'split'
  AND starts_at = unixepoch('2026-12-29T00:00:00+09:00') * 1000
  AND starts_at > CAST(unixepoch('subsec') * 1000 AS INTEGER);
