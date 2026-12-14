-- analytics 연결. through_kst에는 마지막 완료일(한국 시간)을 넣습니다. 기본은 어제입니다.
-- 14일간 출석 처리 성공을 관측한 이용자 중 같은 날 그 후 다시 생성한 이용자입니다.
-- 출석 때의 버전으로 나누며, 같은 이용자가 여러 날 출석해도 버전당 한 번만 셉니다.
-- 같은 시각에 서버에 도착한 묶음은 선후를 알 수 없어 제외합니다. 클릭 귀속이나 인과효과가 아닙니다.
-- 출시일이 섞이면 해당 버전의 14일 전체 비교를 보류합니다. 경로별 이용자는 중복될 수 있습니다.
WITH settings(through_kst) AS (VALUES (NULL)), bounds AS (
  SELECT unixepoch(coalesce(through_kst,date('now','+9 hours','-1 day')),'+1 day','-9 hours')*1000 AS end_at
  FROM settings WHERE through_kst IS NULL OR through_kst<date('now','+9 hours')
), events AS (
  SELECT user_id,server_at,(server_at+32400000)/86400000 AS day,name,
         coalesce(nullif(json_extract(props_json,'$.app_version'),''),'unknown') AS version,
         json_extract(props_json,'$.outcome') AS route
  FROM analytics.events,bounds
  WHERE server_at>=end_at-14*86400000 AND server_at<end_at
    AND name IN ('journey_attendance_succeeded','journey_generation_finished')
    AND json_extract(props_json,'$.policy')='journey-v1'
    AND json_extract(props_json,'$.placement')='app_journey'
), checkins AS (
  SELECT user_id,day,version,min(server_at) AS checked_at
  FROM events WHERE name='journey_attendance_succeeded' GROUP BY user_id,day,version
), users AS (
  SELECT c.version,c.user_id,max(e.server_at IS NOT NULL) AS continued,
         max(e.route IS 'ad') AS ad,max(e.route IS 'ticket') AS ticket
  FROM checkins c LEFT JOIN events e ON e.user_id=c.user_id AND e.day=c.day
       AND e.name='journey_generation_finished' AND e.server_at>c.checked_at
  GROUP BY c.version,c.user_id
)
SELECT version AS 출석시_앱버전,count(*) AS 출석이용자,sum(continued) AS 출석후_재생성이용자,
       round(100.0*sum(continued)/count(*),1) AS 출석후_재생성률,
       sum(ad) AS 광고경유_재생성이용자,sum(ticket) AS 스킵권경유_재생성이용자
FROM users GROUP BY version ORDER BY version;
