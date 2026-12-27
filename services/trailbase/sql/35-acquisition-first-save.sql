-- Attach analytics. Use the last 28 complete KST signup days. No raw IDs or URLs in the output.
-- First ready within 5 min of signup, then generation and save in the same session within 5 min
-- of ready. A late callback, another session or a subsequent referrer cannot replace first touch.
WITH bounds AS (
  SELECT unixepoch('now','+9 hours','start of day','-9 hours')*1000 AS until_ms
), profiles AS (
  SELECT user_id,created_at FROM ait_lotto_profiles,bounds
  WHERE created_at>=until_ms-28*86400000 AND created_at<until_ms
    AND created_at+600000<=unixepoch('now')*1000
), events AS (
  SELECT e.id,e.user_id,e.name,e.server_at,e.client_at,
         json_extract(e.props_json,'$.session_id') AS session,
         json_extract(e.props_json,'$.app_version') AS version,
         json_extract(e.props_json,'$.outcome') AS outcome
  FROM analytics.events e JOIN profiles p USING(user_id)
  WHERE e.name IN ('journey_entered','journey_generation_finished','round_combination_saved','round_result_viewed')
    AND e.server_at>=p.created_at AND json_extract(e.props_json,'$.policy')='journey-v1'
    AND json_extract(e.props_json,'$.placement')='app_journey'
), visits AS (
  SELECT e.*,row_number() OVER (PARTITION BY e.user_id ORDER BY e.server_at,e.id) AS visit
  FROM events e JOIN profiles p USING(user_id)
  WHERE e.name='journey_entered' AND e.server_at<p.created_at+300000
), ready AS (
  SELECT p.user_id,v.session,v.client_at,v.id,coalesce(nullif(v.version,''),'unknown') AS version,
         CASE WHEN v.id IS NULL THEN 'not_observed'
              WHEN v.outcome IN ('ready.search','ready.benefit_tab','ready.miniapphome','ready.store',
                     'ready.all_tab','ready.inbox','ready.push','ready.external_link','ready.external_search',
                     'ready.external_share','ready.shortcut','ready.test','ready.web_stores','ready.share_saved',
                     'ready.share_public','ready.share_control','ready.share_treatment') THEN substr(v.outcome,7)
              ELSE 'unknown' END AS channel
  FROM profiles p LEFT JOIN visits v ON p.user_id=v.user_id AND v.visit=1
), first_generation AS (
  SELECT r.user_id,min(e.client_at) AS generated
  FROM ready r JOIN events e USING(user_id,session)
  WHERE r.session<>'' AND e.name='journey_generation_finished'
    AND e.client_at>=r.client_at AND e.client_at<r.client_at+300000
  GROUP BY r.user_id
), saves AS (
  SELECT r.user_id,e.client_at,CAST(e.outcome AS INTEGER) AS round,
         row_number() OVER (PARTITION BY r.user_id ORDER BY e.client_at,e.id) AS saved
  FROM ready r JOIN first_generation g USING(user_id) JOIN events e USING(user_id,session)
  WHERE e.name='round_combination_saved' AND e.client_at>=g.generated AND e.client_at<r.client_at+300000
), cohort AS (
  SELECT r.version,r.channel,r.id,g.generated,s.saved,
         d.published_at+172800000<=unixepoch('now')*1000 AS mature,
         EXISTS (SELECT 1 FROM events v WHERE v.user_id=r.user_id AND v.name='round_result_viewed'
           AND v.outcome=CAST(s.round AS TEXT) AND v.client_at>=d.published_at AND v.client_at<d.published_at+172800000) AS viewed
  FROM ready r LEFT JOIN first_generation g USING(user_id)
  LEFT JOIN saves s ON s.user_id=r.user_id AND s.saved=1
  LEFT JOIN ait_lotto_ux_draw_publications d ON d.round=s.round AND d.published_at>s.client_at
)
SELECT version,channel,count(*) AS profiles,count(id) AS ready,count(generated) AS generated_5m,
       count(saved) AS saved_5m,sum(mature IS TRUE) AS published_48h,
       sum(mature IS TRUE AND viewed) AS viewed_48h
FROM cohort GROUP BY version,channel ORDER BY profiles DESC,version,channel;
