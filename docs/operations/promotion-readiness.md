# 출석 프로모션 진단

운영 설정과 DB를 읽을 수 있는 서비스 환경에서 실행한다. 서버 상태를 바꾸지 않고 프록시 상태와 원장 집계만 확인한다.

```sh
bun run miniapp:readiness --depot /app/traildepot --require live
bun run miniapp:readiness --depot /app/traildepot --require test
```

- 기본 보고서와 `live`는 운영 중인 캠페인을 확인한다. `test`는 임시 테스트 계정, 기간과 코드가 준비된 경우에만 통과한다. 운영 중에 테스트가 비활성화된 것은 정상이다. `--require`를 지정하면 선택한 검사 실패 시 종료 코드는 2다.
- 현재 지급액은 일일 1P와 7일 연속 출석 10P다. 정책 변경 시 `promotion_test.rs`와 진단 기준을 함께 검토한다. 예산은 캠페인별 한도를 사용하며 건수 제한이 없는 경우에도 잔여 예산을 확인한다. `remainingLocalBudget`은 서버에 등록된 한도에서 예약 금액을 뺀 값이다. 토스 콘솔의 실제 잔액은 별도로 확인한다.
- 지급 확인에는 해당 캠페인과 금액에 맞는 테스트 성공 기록 또는 운영 지급 완료 기록이 필요하다. `testLedger`는 로컬 테스트 기록을 따로 표시한다. 운영 지급 실패, 확인 불가, 10분 초과 대기 건이 있으면 기존 성공 기록이 있어도 운영 검사가 실패한다.
- 종료한 캠페인을 포함한 이력은 [운영 보고서](../../services/trailbase/OPERATIONS.md)에서 확인한다. 원장과 토스 상태가 다르면 기존 거래의 [지급 결과](https://developers-apps-in-toss.toss.im/documentation/common/growth/promotion#id-3)를 확인한다. 진단 결과만으로 재지급하지 않는다.
