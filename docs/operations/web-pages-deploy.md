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
