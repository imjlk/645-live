# AGENTS.md

- 문서보다 코드와 `package.json` 스크립트가 우선입니다.
- 검증: `bun run verify:changed` (바뀐 파일에 해당하는 CI 검사와 저장소 규칙 테스트를 실행).
- 공개 저장소입니다. 커밋·PR·코멘트에서 보안 관련 변경은 공격 경로 없이 중립적으로 씁니다.
- `worker-configuration.d.ts`는 wrangler 바인딩이 바뀔 때만 `cf-typegen`으로 다시 만들고 diff를 확인합니다. 결과가 로컬 `.dev.vars`/`.env`에 따라 달라집니다.
- TrailBase 실행 코드는 `services/trailbase/wasm-guest/src/index.ts`(웹)와 `services/trailbase/miniapp-guest/src/lib.rs`(미니앱)입니다. `traildepot/scripts/index.ts`는 이전 V8 코드입니다(같은 폴더의 `reconcile-lotto-stats.ts`는 컨테이너 시작 시 실행됩니다).
- 토스 미니앱의 사용자에게 보이는 변경에는 `.sampo/changesets/*.md`(`npm/@645/toss`)를 추가합니다.
- 운영 절차는 `docs/operations/`, TrailBase 운영은 `services/trailbase/OPERATIONS.md`에 있습니다.
