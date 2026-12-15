-- analytics 연결. KST 기준 어제까지 14일. 첫 NULL에 정식 공개 다음 날을 넣어 테스트와 공개 당일을 제외하세요.
-- 두 번째 NULL은 재조회할 마지막 완료일입니다. 노출 시점(누락 시 클릭 시점)으로 집계합니다.
-- 같은 앱 버전·화면·버튼 안에서 사용자별로 한 번만 셉니다. 서로 다른 버튼의 이용자 수는 합산할 수 없습니다.
-- 출석 버튼은 클릭한 뒤 같은 흐름에서 시작한 첫 생성만 연결합니다. 광고와 스킵권은 사용자가 직접 고릅니다.
-- 결과 안내는 보관함으로 이동한 클릭까지만 집계합니다. 실제 결과 열람은 30번에서 확인하세요.
-- 전송 지연·종료로 완료가 누락될 수 있습니다. 미완료를 모두 오류로 보지 마세요.
WITH settings(first_full_kst,through_kst) AS (VALUES (NULL,NULL)),
bounds AS (
  SELECT unixepoch(coalesce(through_kst,date('now','+9 hours','-1 day')),'+1 day','-9 hours')*1000 AS until_ms,
    coalesce(unixepoch(first_full_kst,'-9 hours')*1000,0) AS first_ms
  FROM settings WHERE through_kst IS NULL OR through_kst<date('now','+9 hours')
), events AS (
  SELECT user_id,client_at,name,json_extract(props_json,'$.app_version') AS version,
    json_extract(props_json,'$.session_id') AS session,json_extract(props_json,'$.flow_id') AS flow,
    json_extract(props_json,'$.entry_point') AS entry,json_extract(props_json,'$.outcome') AS outcome
  FROM analytics.events,bounds
  WHERE server_at>=max(first_ms,until_ms-14*86400000)-86400000
    AND client_at>=max(first_ms,until_ms-14*86400000) AND client_at<until_ms
    AND json_extract(props_json,'$.placement')='app_journey' AND json_extract(props_json,'$.policy')='journey-v1'
    AND name IN ('after_attendance_viewed','after_attendance_clicked','journey_generation_started',
                 'journey_generation_finished','journey_generation_failed','results_prompt_viewed','results_prompt_clicked')
), actions AS (
  SELECT user_id,version,session,flow,
    CASE WHEN entry='saved' THEN 'results_'||outcome ELSE entry END AS button,
    max(name IN ('after_attendance_clicked','results_prompt_clicked')) AS clicked,
    max(name='journey_generation_started') AS started,
    max(name='journey_generation_finished') AS done,
    max(name='journey_generation_finished' AND outcome='ad') AS ad,
    max(name='journey_generation_finished' AND outcome='ticket') AS ticket,
    max(name='journey_generation_failed' AND outcome='ad_in_progress') AS waiting
  FROM events WHERE length(session)>0 AND length(flow)>0 AND (
    (entry IN ('attendance_free','attendance_choice','attendance_return') AND name NOT LIKE 'results_prompt_%')
    OR (entry='saved' AND name IN ('results_prompt_viewed','results_prompt_clicked') AND outcome IN ('generator','live')))
  GROUP BY user_id,version,session,flow,button
  HAVING max(name IN ('after_attendance_viewed','after_attendance_clicked','results_prompt_viewed','results_prompt_clicked'))
), people AS (
  SELECT version,button,user_id,max(clicked) clicked,max(clicked AND started) started,
         max(clicked AND done) done,max(clicked AND ad) ad,max(clicked AND ticket) ticket,max(clicked AND waiting) waiting
  FROM actions GROUP BY version,button,user_id
)
SELECT version AS 앱버전,button AS 경로,count(*) AS 노출자,sum(clicked) AS 클릭자,
       round(100.0*sum(clicked)/count(*),1) AS 클릭률,
       CASE WHEN button LIKE 'attendance_%' THEN sum(started) END AS 생성시도자,
       CASE WHEN button LIKE 'attendance_%' THEN sum(done) END AS 생성완료자,
       CASE WHEN button LIKE 'attendance_%' THEN round(100.0*sum(done)/nullif(sum(clicked),0),1) END AS 클릭대비_생성완료율,
       CASE WHEN button LIKE 'attendance_%' THEN sum(ad) END AS 광고경유,
       CASE WHEN button LIKE 'attendance_%' THEN sum(ticket) END AS 스킵권경유,
       CASE WHEN button LIKE 'attendance_%' THEN sum(waiting) END AS 광고진행중_거절
FROM people GROUP BY version,button ORDER BY version,button;
