# 미니앱 첫 방문과 보관

[토스 유입경로](https://developers-apps-in-toss.toss.im/documentation/common/growth/analytics/referrer)와 [공유 링크](https://developers-apps-in-toss.toss.im/documentation/common/growth/share/miniapp-share-link)를 이용한다. 같은 앱 화면을 오갈 때 첫 유입을 다시 배정하지 않는다. 허용한 분류 외에는 `unknown`으로 두며 원본 주소, 검색어, 보관 번호와 웹 식별자를 보내지 않는다.

- `lotto_entry_opened`는 앱 문서가 열린 횟수다. 인증된 준비 기록은 첫 `journey_entered`의 `ready.` 뒤에 경로를 남긴다. 같은 문서에서 날짜가 바뀐 뒤의 준비 기록은 이전 경로를 물려받지 않는다.
- `web_stores`는 전용 링크로 열린 홈에서만 쓴다. [웹 안내](web-pages-deploy.md)의 웹 열기 클릭과 앱 진입은 별개다. 수신자가 공유 링크를 재전달할 수 있으므로 최초 공유자를 추정하지 않는다.
- `share_control`과 `share_treatment`는 기존 실험 문구다. `share_saved`는 보관함에서, `share_public`은 공개 결과에서 만든 후속 링크다. 모두 공개 추첨 회차만 연다. `lotto_share_landed`에서 5분 안에 처음 성공한 생성과 그 조합의 보관을 각각 `lotto_share_generated`, `lotto_share_saved`로 기록한다. 기존 사용자를 포함한다.

## 신규 유입 비교

운영 DB에 통계 DB를 `analytics`로 연결한 읽기 전용 세션에서 [신규 프로필 집계](../../services/trailbase/sql/35-acquisition-first-save.sql)를 실행한다. 최근 완료된 한국 시간 28일의 신규 프로필을 한 번씩 센다. 자정 직후에는 두 관측 구간이 끝난 프로필만 포함한다.

1. 가입 후 5분 안에 처음 관측한 준비 세션만 사용한다. 기록 자체가 없으면 `not_observed`, 경로가 없는 이전 버전이나 식별할 수 없는 경로는 `unknown`이다.
2. 첫 준비 이후 5분 안에 같은 세션에서 순서대로 생성 성공과 보관을 관측한 사람을 센다. 여러 조합을 만든 경우 같은 조합인지 확인할 수 없으므로 공유 조합을 추적한 SDK 이벤트와 구분한다.
3. 첫 보관 회차의 실제 발표 시각부터 48시간이 지난 경우에만 결과 확인율의 분모에 넣는다. 이후 방문에서 같은 회차를 확인해도 인정한다. 발표 시각이 없는 과거 회차는 제외한다.

유입경로별 인원은 토스의 신규 유저 수, 광고 노출 수와 각각 분모가 다르다. 기존 주간 실험의 배정과 판정에는 이 집계를 사용하지 않는다.
