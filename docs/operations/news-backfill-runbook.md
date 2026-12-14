# News and Draw Backfill Runbook

뉴스/회차 데이터 백필은 운영 데이터가 공개 URL에 반영되는지까지 확인합니다.

## 발행 전 미리보기

GitHub Actions의 `Generate Lotto News Content`에서 `preview`를 켜고 회차 또는 최근 회차 수를 지정합니다. 이미 발행된 기사도 대상으로 삼으며 파일 저장, 커밋, 배포, 검색 제출은 건너뜁니다. 로컬에서는 아래처럼 실행합니다.

```bash
NEWS_PREVIEW=true LOOKBACK_ROUNDS=3 USE_AI=true node scripts/news/generate-news-content.mjs
```

로그에서 `[news] preview`로 제목·요약·도입부·해설을 비교합니다. `source=glm-5.4`는 모델 문장이 채택된 경우이고, `source=computed`는 회차 데이터로 작성한 기본 문안입니다. 모델 기본값은 `glm-5.4`이며 GitHub Actions 변수 또는 로컬 환경의 `ZAI_MODEL`로 바꿀 수 있습니다. 키가 없거나 응답을 사용할 수 없으면 기본 문안을 사용합니다.

## News Backfill

특정 회차 뉴스만 생성:

```bash
ROUND=1220 FORCE=false USE_AI=true node scripts/news/generate-news-content.mjs
```

최근 N개 회차 누락분 확인:

```bash
LOOKBACK_ROUNDS=10 FORCE=false USE_AI=true node scripts/news/generate-news-content.mjs
```

AI 없이 fallback 템플릿으로 생성:

```bash
LOOKBACK_ROUNDS=10 FORCE=false USE_AI=false node scripts/news/generate-news-content.mjs
```

생성 후 확인:

- `pages/www/src/content/news/*.mdx` 변경 범위 확인
- `bun run www build`
- `CHANGED_NEWS_FILES`를 지정해 prewarm dry run 범위를 좁혀 실행

## Prewarm and Search Submission

변경된 뉴스 파일만 prewarm:

```bash
CHANGED_NEWS_FILES=pages/www/src/content/news/lotto-1220.mdx \
SITE_BASE_URL=https://645.live \
node scripts/seo/prewarm-news-assets.mjs
```

검색엔진 제출은 운영 키가 있을 때만 실행합니다.

```bash
CHANGED_NEWS_FILES=pages/www/src/content/news/lotto-1220.mdx \
SITE_BASE_URL=https://645.live \
INDEXNOW_HOST=645.live \
node scripts/seo/submit-indexnow.mjs
```

## Acceptance Checks

- `/news`, 최신 기사, `/feed.xml`, `/sitemap.xml`이 200 응답
- 기사 HTML에 canonical, `og:image`, `NewsArticle` JSON-LD 존재
- OG 이미지가 `image/png`로 응답
- sitemap과 feed에 최신 기사 항목 반영
- prewarm 실패 URL이 있으면 `docs/operations/news-discover-checklist.md` 순서로 재확인
