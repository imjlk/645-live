# 645.live Monorepo

한국 로또 645 통계/분석 서비스의 모노레포입니다.

- 웹: <https://645.live>
- 토스 미니앱 645 번호 생성기: <https://minion.toss.im/z5rUtwq9>

## 워크스페이스 구조

웹:

- `pages/www`: SvelteKit 웹 앱 (Cloudflare Pages)
- `packages/api`: 웹 RPC 라우터
- `packages/shared`: 웹·RPC 공용 계약과 타입 (typia)
- `packages/sdk`, `packages/cli`: 645.live 공개 API용 SDK와 CLI
- `packages/og-image-core`: OG 이미지 공용 렌더링 로직
- `packages/trailbase-adapter`: TrailBase 클라이언트 어댑터

Workers:

- `workers/og-645-live`: OG 이미지 생성
- `workers/indexnow-645-live`: IndexNow 제출
- `workers/news-scheduler-645-live`: 뉴스 생성 스케줄
- `workers/auth-hasher-645-live`: 웹 로그인용 비밀번호 해시 (서비스 바인딩 전용)

토스 미니앱:

- `apps/toss`: 645 번호 생성기 WebView 앱
- `packages/lotto-core`: 미니앱 공용 로또 로직
- `vendor/trailbase-apps-in-toss-kit`: 앱인토스 키트 (git submodule)

백엔드와 운영:

- `services/trailbase`: TrailBase depot, 미니앱 Rust guest(`miniapp-guest`), 웹 wasm guest, 운영 스크립트
- `scripts/`: 뉴스 생성(`news`), 정적 데이터(`ssg`), SEO·IndexNow(`seo`), 미니앱 릴리스·스모크(`miniapp`)
- `docs/operations`: 운영 런북

## 빠른 시작

사전 요구사항:

- Bun
- Docker
- Node.js (일부 서브패키지 스크립트에서 사용)

실행 순서:

```bash
git submodule update --init --recursive
bun install
cp pages/www/.env.example pages/www/.env
cp workers/og-645-live/.env.example workers/og-645-live/.env

# PostgreSQL
bun run www db:start

# TrailBase 서버
bun run trail

# 웹 앱
bun run www dev

# (선택) OG Worker 단독 실행
bun run og dev
```

## 자주 쓰는 명령어

루트:

- `bun run format`: Biome 포맷/체크
- `bun run lint`: Biome 린트

웹 앱 (`pages/www`):

- `bun run www dev`
- `bun run www check` (`TRAILBASE_URL`, `PUBLIC_TRAILBASE_URL` 필요: `.env` 또는 환경 변수)
- `bun run www build`
- `bun run www test:e2e`
- `bun run www db:push`

Workers:

- `bun run og dev` / `bun run og check` / `bun run og test`
- `bun run indexnow dev` / `bun run indexnow test`
- `bun run --cwd workers/news-scheduler-645-live check`

토스 미니앱:

- `bun run toss dev`
- `bun run miniapp:check`, `bun run miniapp:test`
- `bun run miniapp:wasm`: Rust guest 빌드
- `bun run miniapp:smoke`: 로컬 TrailBase 스모크

SDK·CLI:

- `bun run sdk check` / `bun run sdk build`
- `bun run cli check`

TrailBase WASM guest (`services/trailbase/wasm-guest`):

- `npm --prefix services/trailbase/wasm-guest run dev`
- `npm --prefix services/trailbase/wasm-guest run build`

## 참고 문서

- `/docs/operations/*`: 뉴스 백필, IndexNow, 광고·출석 실험 등 운영 절차
- `/docs/reviews/*`, `/TODO`: 과거 검토 기록과 백로그 메모로, 현재 구현의 기준 문서는 아닙니다.
