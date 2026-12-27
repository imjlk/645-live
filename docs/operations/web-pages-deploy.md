# 웹 배포·광고 운영 설정

코드에 없는 Cloudflare 대시보드와 AdSense 계정 설정입니다. 코드 쪽 설정은 `pages/www/wrangler.jsonc`, `pages/www/.env.example`이 기준입니다.

## Cloudflare Pages (프로젝트 `645-live`)

main에 push하면 Cloudflare Git 연동이 자동 배포합니다. 대시보드 빌드 설정:

| 항목 | 값 |
| --- | --- |
| Root directory | `pages/www` |
| Build command | `cd ../.. && bun install --frozen-lockfile && bun run www build` |
| Build output directory | `.svelte-kit/cloudflare` |

- Root directory가 `pages/www`이면 Pages는 `pages/www/wrangler.jsonc`의 `vars`를 대시보드 값보다 우선합니다. `BUN_VERSION`, `SKIP_DEPENDENCY_INSTALL`을 대시보드에만 넣으면 빌드 때 덮어써집니다.
- `SKIP_DEPENDENCY_INSTALL=1`이 없으면 Pages의 자동 `npm install`이 `workspace:*`에서 실패합니다.

## AdSense

- 수동 슬롯은 `PUBLIC_ADSENSE_SLOTS`(배포 환경 변수)에 실제 광고 단위 ID를 매핑해야 켜집니다. 키 목록은 `.env.example`에 있습니다.
- 자동 광고는 계정 설정이라 코드의 슬롯과 별개입니다. QR·로그인·내 기록 페이지 제외, 카메라/입력/생성 버튼 제외 영역, 모바일 하단 탐색과 앵커 광고 중첩을 AdSense에서 점검합니다.
- 자체 `ad_slot_visible` 이벤트는 Google Active View 공식 수치가 아닙니다. 수익 비교는 AdSense 보고와 기간·시간대·기기 기준을 맞춥니다.

## 웹 번호 생성 경로

GA4에서 이벤트 범위 맞춤 측정기준 `entry`를 등록하고, 배포일을 제외한 같은 요일 구성의 14일 단위로 비교합니다. `home_result`는 홈 당첨 결과, `history_result`는 회차 상세, `news_article`은 뉴스 본문 아래의 링크입니다. 번호 통계에서 포함과 제외를 누른 경우 각각 `stats_include`, `stats_exclude`를 사용합니다. `pick` 값은 생성 조건에만 사용합니다. 그 외 경로는 `other`입니다. 공유된 링크도 같은 값으로 기록될 수 있습니다.

- `generator_entry_viewed`는 탭이 보이고 링크의 절반 이상이 1초간 보이면 한 번 기록합니다. 1초 전에 눌러도 클릭 직전 노출 한 번을 기록합니다. 키보드 및 가운데 버튼으로 연 경우도 `generator_entry_clicked`에 포함합니다.
- `generator_opened` → `generate_started` → `generate_complete` → `generate_saved`는 같은 세션의 유입 흐름입니다. 새 생성의 보관 전환율은 내보낸 이벤트에서 `generate_complete`와 `generate_saved`의 `attempt_id`가 같은 건만 연결하고 보관 이벤트의 `recovered=1`은 제외합니다. 완료는 새 생성 요청이 확인된 경우, 보관은 해당 화면에서 생성하거나 복구한 각 결과를 처음 저장한 경우입니다. 이벤트 건수에는 반복 생성과 여러 조합 보관이 포함됩니다.
- `generator_schema=web_v2`에서 `generate_unconfirmed`는 재확인 가능한 대기 건, `generate_failed`는 조건 오류 등으로 중단된 건, `generate_skipped`는 다른 탭에서 이미 처리하는 등 실행할 요청이 사라진 경우입니다. `generate_retry`는 재확인 시도이며 `generate_recovered`는 이전 요청이 확인된 경우입니다. 새 생성 건수에 복구를 합산하지 않습니다.
- 같은 화면 안에서 시작부터 결과와 첫 보관까지 임의의 `attempt_id`로 연결합니다. 다시 불러온 대기 건에는 새 값을 쓰고 경로는 `other`로 둡니다. 이 값은 브라우저에 저장하지 않고 고유값이 많으므로 GA 보고서 차원으로 등록하지 않습니다. QA에서는 새 탭, 페이지 이동, 첫 생성, 중복 보관, 재시도를 각각 확인하고 분석 도구가 차단돼도 생성이 되는지 점검합니다.
- 생성 완료율과 함께 AdSense 페이지 RPM, 세션당 조회수, 재방문을 확인합니다. 광고 차단이나 분석 거부로 이벤트가 빠질 수 있습니다. 이 경로만으로 개인별 광고수익이나 광고 클릭을 추정할 수 없습니다.

## 판매점에서 토스로 이동

2027년 1월 3일 오전 6시(한국 시간) 이후 서버에서 불러온 당첨 판매점 목록에만 하단 안내를 교체한다. 조회 결과가 있을 때 목록 아래 버튼을 보여 주고 같은 페이지의 일반 푸터 안내는 생략한다. 조회 조건은 링크와 통계에 전달하지 않는다.

- `placement=winning_stores`의 `miniapp_banner_viewed`와 `miniapp_entry_clicked` 중 `action=launch`인 클릭을 비교한다. 버튼이 1초 동안 절반 이상 보이거나 먼저 클릭한 경우 노출을 한 번 기록한다. 홈·생성기의 `web_entry`와 푸터의 집계에서 분리한다.
- `PUBLIC_TOSS_STORES_SHARE_URL`에는 공식 SDK로 `intoss://645-live/?entry=web_stores`에 대해 발급하고 확인한 링크만 넣는다. 비어 있으면 공용 링크로 연결한다. 공용 링크의 앱 진입과 첫 보관은 판매점으로 귀속하지 않는다.
