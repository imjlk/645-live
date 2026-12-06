# indexnow-645-live

공개 콘텐츠 변경을 모아 GitHub Actions relay에 넘기는 Worker입니다. 동작과 운영 절차는 `docs/operations/indexnow.md`가 기준입니다.

- IndexNow POST는 Cloudflare 공유 egress가 429를 받으므로 Worker가 아니라 relay(`.github/workflows/indexnow-relay.yml`)가 보냅니다.
- 배포 전에 `INDEXNOW_KEY`, `INDEXNOW_RUN_TOKEN`을 Wrangler secret으로 설정합니다. `INDEXNOW_RUN_TOKEN`은 GitHub의 `INDEXNOW_RELAY_TOKEN`과 같아야 합니다.
