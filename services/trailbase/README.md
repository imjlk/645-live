# TrailBase Service (`services/trailbase`)

645.live에서 사용하는 TrailBase 실행 자산(depot, scripts, wasm guest)입니다.

## 구성

- `traildepot/`: TrailBase 런타임 디렉터리
- `traildepot/migrations/`: DB 마이그레이션 SQL
- `wasm-guest/src/index.ts`: 웹용 커스텀 API 라우트와 크론 (빌드 결과가 `traildepot/wasm/component.wasm`)
- `miniapp-guest/src/lib.rs`: 미니앱 Rust guest의 라우트와 잡
- `traildepot/scripts/index.ts`: 이전 V8 스크립트(롤백 기록용). `reconcile-lotto-stats.ts`는 `entrypoint.sh`가 시작 시 실행합니다.
- `traildepot/wasm/component.wasm`: 배포된 WASM 컴포넌트
- `wasm-guest/`: WASM 소스/빌드 프로젝트

## 실행

루트에서 TrailBase 컨테이너 실행:

```bash
bun run trail
```

이 명령은 `services/trailbase/traildepot`을 컨테이너에 마운트해서 실행합니다.

기본 startup backfill 동작:

- 추첨 결과 backfill은 DB 최신 회차 이후의 신규 회차만 가져옵니다.
- 통계는 컨테이너 시작 시 Bun과 정기 WASM 작업이 같은 `traildepot/lotto-stats-reconcile.ts`로 검사합니다. 첫 부팅에서 추첨 테이블이 아직 없으면 건너뜁니다. 누락 시 한 트랜잭션에서 재계산하고 회차별 건수와 번호·번호쌍·보너스 합계를 확인한 뒤 반영합니다.
- 당첨점 backfill은 최근 범위를 확인하되, 이미 데이터가 있는 회차는 건너뜁니다.
- 당첨점을 강제로 다시 수집하려면 `bun services/trailbase/traildepot/import-top-store.ts latest-range 10 --refresh` 같은 방식으로 실행합니다.

운영 이미지는 읽기 전용 회차 조회가 성공해야 정상으로 표시됩니다. 시작 중에는 2초, 정상 운영 중에는 30초 간격으로 확인합니다. API 이용량을 볼 때는 `645-runtime-health` 요청을 구분합니다.

시작 작업과 요청 취소 후 복구 검증은 저장소 루트에서 실행합니다. 테스트 컨테이너는 네트워크와 기존 데이터 디렉터리를 연결하지 않습니다.

```sh
docker build -f services/trailbase/Dockerfile -t 645-trailbase:miniapp .
python3 scripts/miniapp/trailbase-recovery-smoke.py
```

## WASM guest 개발

```bash
# 개발(핫리로드)
npm --prefix services/trailbase/wasm-guest run dev

# 빌드 + traildepot/wasm/component.wasm 반영
npm --prefix services/trailbase/wasm-guest run build
```

## 운영 원칙

- `traildepot/data/*.db`는 런타임 데이터입니다. 변경은 마이그레이션이나 잡으로 합니다.
- 잡에서 전체 `VACUUM`을 실행하지 않습니다. 서비스 쓰기를 오래 막습니다.
- 주간 보관 행(`lotto_generation_weekly_archives`)과 결과 비교 임시 조합에는 개인 식별자·별칭·요청 ID를 저장하지 않습니다.
- 회차별 등수 집계는 생성된 번호의 일치 건수입니다. 실제 구매 인증이나 당첨금 지급 통계가 아닙니다. 복구할 수 없는 회차를 0건으로 추정하지 않습니다.
- 배포 순서: TrailBase 이미지(마이그레이션·잡·API) → 웹 → Sampo 미니앱 릴리스. 앱 제출만으로 서버는 갱신되지 않습니다.

잡 일정, 보관·정리 규칙, 공개 API 형식은 `miniapp-guest/src`와 마이그레이션이 기준입니다. 운영 절차는 `OPERATIONS.md`에 있습니다.
