# OG Image Worker

`645.live/og`, `645.live/og/news/:slug`의 1200×630 공유 이미지를 만듭니다. Pages는 `OG_645_LIVE` 서비스 바인딩으로 호출하고, 이미지 구성은 `packages/og-image-core`에 있습니다. 요청 옵션·캐시 규칙은 `src/`와 테스트가 기준입니다.

- 워커가 추첨 결과를 추정하지 않습니다. 번호가 없으면 구간 범위 볼만 표시합니다.
- 디자인 버전은 `config/og.mjs` 한 곳에서 관리합니다. 디자인을 바꾸면 날짜 뒤 접미사(예: `balls-v1`)를 올립니다. 캐시 키가 이 접미사를 따르는지는 `scripts/repo-checks`가 검사합니다.
- PNG는 `@cf-wasm/satori`의 SVG를 `@cf-wasm/resvg`(`/workerd` 진입점)로 직접 넘겨 만듭니다. `@cf-wasm/og`는 구형 resvg WASM을 쓰므로 사용하지 않습니다.
- 이 워크스페이스는 Wrangler 4.131.1을 따로 고정합니다. 공용 catalog(4.74.0)를 함께 올리면 Pages 병렬 prerender에서 SQLite 잠금 오류가 재현되므로 웹 빌드까지 확인합니다.
- main 머지는 웹만 자동 배포합니다. 새 OG 버전은 워커(`bun run og deploy`)를 먼저 배포한 뒤 Pages를 배포합니다.
- 로컬 스모크: `bun run og dev --port 8896` 후 `bun scripts/og/smoke.mjs http://127.0.0.1:8896 /tmp/645-og-previews`.
