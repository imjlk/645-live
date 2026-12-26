-- Private analytics attachment. Export the single text column without a header as JSONL.
-- The ranks are local to this export. Do not merge separate exports or commit the data.
WITH selected AS (
  SELECT dense_rank() OVER (ORDER BY e.user_id) AS visitor,
         e.id,e.client_at,e.name,e.props_json,p.published_at,
         CASE WHEN e.name='ux_exposed' AND EXISTS (
           SELECT 1 FROM json_each(w.stopped) s
           WHERE s.value||'_'||w.mode||'_v'||w.revision=json_extract(e.props_json,'$.ux_experiment')
         ) THEN 1 END AS stopped
  FROM analytics.events e
  JOIN ait_lotto_ux_week w ON w.id=1
   AND json_extract(e.props_json,'$.ux_revision')=w.revision
   AND json_extract(e.props_json,'$.ux_start')=w.starts_at
  LEFT JOIN ait_lotto_ux_draw_publications p ON p.round=json_extract(e.props_json,'$.draw_round')
  WHERE e.name IN ('ux_exposed','ux_outcome','ux_activity')
    AND e.user_id IS NOT NULL AND e.client_at>=w.starts_at AND e.client_at<w.starts_at+604800000
)
SELECT json_patch(
  json_object('visitor',CAST(visitor AS TEXT),'timestampMs',client_at,
              'log_name','lotto_'||name,'params',json_remove(props_json,'$.draw_round')),
  json_object('resultPublishedAtMs',published_at,'stopped',stopped)
) AS event
FROM selected ORDER BY client_at,id;
