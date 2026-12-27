# @645/toss

## 2.4.1 — 2026-12-27

### Patch changes

- [07327b6](https://github.com/imjlk/645-live/commit/07327b6d52c4479d0140619ba901a36d94bbf392) 다시 방문했을 때 이전 광고의 처리 상태를 반영해 번호 생성 안내가 표시되도록 개선했어요.

## 2.4.0 — 2026-12-26

### Minor changes

- [834a6d0](https://github.com/imjlk/645-live/commit/834a6d0645d06cefdd9cccd0d11c92ce1e7a8acb) 번호 보관과 추첨 결과 확인을 간편하게 개선했어요.

## 2.3.9 — 2026-12-19

### Patch changes

- [fcba3ea](https://github.com/imjlk/645-live/commit/fcba3ea20466b33b57af9fac5f311b5689604109) 보관함에서 추첨 예정 시간을 확인하고 아직 보지 않은 회차의 결과를 바로 열 수 있어요.

## 2.3.8 — 2026-12-15

### Patch changes

- [bf1c3ff](https://github.com/imjlk/645-live/commit/bf1c3ffe2e1ab0be834780ba834ddffeff8a1231) 이전 광고가 처리 중이면 남은 시간을 확인할 수 있어요. 보관한 회차와 새 추첨 결과를 더 쉽게 찾고, 출석 후 다음 번호를 만드는 흐름을 개선했어요.
- [eb26fd0](https://github.com/imjlk/645-live/commit/eb26fd0832d436ca20dc7e74b7a47f45e3e27de1) 앱인토스 웹뷰 SDK를 3.13.0으로 업데이트하고 결제 오류 처리에 사용하는 연동 키트를 갱신했어요.

## 2.3.7 — 2026-12-14

### Patch changes

- [c234daa](https://github.com/imjlk/645-live/commit/c234daa90e10d59a3bd1fd78f5f94776310c0d0e) 사용 통계 전송이 서버에서 받지 않는 묶음 때문에 멈추지 않도록 했어요.
- [333546d](https://github.com/imjlk/645-live/commit/333546dab26eb649f1680b92529f9c273b3d1b4e) 출석을 마치고 바로 다음 조합을 만들 수 있어요. 광고나 스킵권이 필요하면 번호 만들기 화면에서 직접 선택하고, 광고 제거 상품의 적용 범위와 일회성 구매 가격을 미리 확인할 수 있어요.
- [5f168bc](https://github.com/imjlk/645-live/commit/5f168bc699265100976abff99c9c6b7d8aaaa9a1) 로그인 상태 저장과 계정 확인이 더 안정적으로 동작하도록 앱인토스 키트를 업데이트했어요.

## 2.3.6 — 2026-11-26

### Patch changes

- [ae29920](https://github.com/imjlk/645-live/commit/ae29920fd27f0c246f1dcabf5e795ddde86bae0f) 첫 무료 번호 생성 버튼 문구를 비교하고, 결과 알림에 동의한 이용자의 회차 등록이 누락되면 다음 연결에서 복구합니다. 번호를 보관한 이용자가 추첨 후 48시간 안에 결과를 확인했는지 회차별로 측정합니다.
- [e13a3e0](https://github.com/imjlk/645-live/commit/e13a3e040b508dd691127eaf44653c328ad22d75) 생성 광고가 필요한 순간과 출석·설정 화면에서 광고 제거 상품을 확인할 수 있어요. 전용 화면에서 적용 범위와 일회성 구매 가격을 보고 구매하거나 기존 구매를 복원할 수 있어요.

## 2.3.5 — 2026-11-21

### Patch changes

- [f18c826](https://github.com/imjlk/645-live/commit/f18c826904373b432a9fe3be10673e2e333a4450) 번호 생성 후 오늘 출석하기를 한 번 눌러 출석할 수 있어요. 어제 출석을 복구할 수 있는 경우에는 먼저 선택할 수 있어요. 출석 후에는 내일 이어갈 도장을, 번호 보관 후에는 해당 회차의 추첨일을 확인할 수 있어요.

## 2.3.4 — 2026-11-18

### Patch changes

- [e29061a](https://github.com/imjlk/645-live/commit/e29061a6bede396af0fead202465ca705e3fb79f) Recover interrupted attendance requests by checking the server result and retrying once within the same account and attendance day. Preserve existing attendance and reward rules and improve failure diagnostics without adding guidance.
- [59d7f6f](https://github.com/imjlk/645-live/commit/59d7f6f3352365ed6c0ec85ccccd7c7ec99ef1ab) 출석할 수 있는 날에는 출석 화면을 열면 오늘 출석하기 버튼이 도장과 혜택 안내보다 먼저 보입니다.
- [2b3259e](https://github.com/imjlk/645-live/commit/2b3259e0153a12b406c7b030142efa92131e147b) 번호 생성 준비 중 상태와 첫 화면의 최소 로딩 화면을 표시합니다. 문서 진입부터 생성 준비까지의 시간과 생성·보관 버튼의 노출 및 클릭을 구분해 측정합니다. 기존 출석과 보상 기준은 유지합니다.
- [9385ed4](https://github.com/imjlk/645-live/commit/9385ed4433e4d65dc287fa099b0bbfd112248bc2) 출석 가능한 상태에서는 출석을, 출석 후 첫 보관 전에는 보관을 우선 표시하고, 확인하지 않은 보관 번호 결과를 첫 화면 상단으로 옮깁니다. 안내를 추가하거나 출석·보상 규칙을 바꾸지 않습니다. 화면 재진입의 버튼 노출 중복과 초기 로딩 실패 측정을 보완합니다.

## 2.3.3 — 2026-11-12

### Patch changes

- [3a88c64](https://github.com/imjlk/645-live/commit/3a88c641dc8448782ee3ea8a8c6dc3d68448bfd3) Keep content behind the floating navigation and preserve statistics controls, scrolling filters and skip-ticket prompt spacing.
- [efa679e](https://github.com/imjlk/645-live/commit/efa679eb30a7da6a0545d31325526c1162d4de26) Show current attendance reward amounts and concise budget/start notices without changing earned rewards, attendance rules or benefit periods.

## 2.3.2 — 2026-11-12

### Patch changes

- [b76d2ed](https://github.com/imjlk/645-live/commit/b76d2edcedd90b4b47c212748cedd4288ab902ef) Make attendance guidance prominent after generation and connect completed attendance to saving numbers and the next visit.
- [76816ec](https://github.com/imjlk/645-live/commit/76816ec34ff6a18a14554a3b46e75377628f4643) Improve purchase and ad completion event delivery when returning from native screens or closing the app.
- [e57e497](https://github.com/imjlk/645-live/commit/e57e497a06a1fd8b6c0c5df5addf17d6f1ce0a40) Keep interstitial callbacks until the ad closes before submitting completion receipts.
- [1e43d2c](https://github.com/imjlk/645-live/commit/1e43d2c02b76b102218353a449cdf7ba7c456c20) Measure visible purchase information, offer exposure and purchase-button clicks separately from checkout outcomes.

## 2.3.1 — 2026-11-11

### Patch changes

- [d6087b0](https://github.com/imjlk/645-live/commit/d6087b084c907bd7bca31bd6b86582297b4c6784) Refine navigation selection, attendance and generation actions, live previews, and saved-number controls. Add an attendance entry to the ad-removal information screen and retain its purchase source in diagnostics.

## 2.3.0 — 2026-11-11

### Minor changes

- [2f7ab03](https://github.com/imjlk/645-live/commit/2f7ab03af76dbcac9370ef92a2e44c51906f3130) Place attendance guidance next to generated numbers and saving actions. Add generation and attendance journey diagnostics, separating successful ad, skip-ticket, purchased and free continuation paths.
- [523df26](https://github.com/imjlk/645-live/commit/523df26fa8b6538d5a7cfdcfe62129524b99482f) Preserve pending ad completion across restarts and retry transient completion failures without showing another ad. Add separate purchase entry, checkout, cancellation and verified completion diagnostics.

### Patch changes

- [3568874](https://github.com/imjlk/645-live/commit/3568874bf919894a5f60cd90b71778dc0d029107) Add validated revenue synchronization and reporting freshness, purchase conversion and ad completion diagnostics.

## 2.2.0 — 2026-11-09

### Minor changes

- [87da617](https://github.com/imjlk/645-live/commit/87da6179d5d3f9684fad88d368c2dfb5b5dac23c) 처음 출석한 날부터 15일 동안 매일 출석과 7일 연속 출석으로 토스 포인트를 받는 출석 혜택 안내를 추가했어요. 혜택이 시작되기 전, 진행 중, 끝난 뒤의 안내 문구를 구분해서 보여줘요.

### Patch changes

- [cd79f8b](https://github.com/imjlk/645-live/commit/cd79f8b1dd358baaed18e81df40b4f691e9832af) 구매 화면에서 취소하고 돌아왔을 때 오류 안내 없이 다시 구매할 수 있도록 개선했습니다.

## 2.1.0 — 2026-11-07

### Minor changes

- [e045db2](https://github.com/imjlk/645-live/commit/e045db2cd87b2a2237e8e07b387a4c3017f72bc6) 설정에서 배너와 번호 생성 광고를 한 번의 구매로 제거하고 토스 계정의 구매를 복원할 수 있어요.

## 2.0.1 — 2026-11-06

### Patch changes

- [6801899](https://github.com/imjlk/645-live/commit/6801899c38af02b44c956b565edb02de93693565) 번호 생성 실험의 활동 지표 동기화를 수정했습니다.

## 2.0.0 — 2026-11-06

### Major changes

- [53ca304](https://github.com/imjlk/645-live/commit/53ca30400b73996a221e679855eccf2f62c5fadb) 번호 생성기 화면을 앱인토스 WebView SDK 3으로 전환했습니다.

## 1.9.1 — 2026-11-05

### Patch changes

- [e1b0976](https://github.com/imjlk/645-live/commit/e1b0976f3c5ba7017d6933517e844e6a15971649) Fix ad skip ticket requests and preserve compatibility with previously installed app versions. Keep retries idempotent without charging an additional ticket.

## 1.9.0 — 2026-11-05

### Minor changes

- [0d40bf4](https://github.com/imjlk/645-live/commit/0d40bf46fc9e262e794034e6601a28facca86a45) Simplify attendance progress and update generation continuation behavior. Improve advertising report attribution and retain compatibility with earlier app versions.

## 1.8.1 — 2026-11-02

### Patch changes

- [b58edd7](https://github.com/imjlk/645-live/commit/b58edd7881f808a0c5123d696378801ed747bdc5) Clarify the attendance reward change notice, show why a point reward cannot be paid, and explain ad skip tickets on data deletion and in the privacy notice.

## 1.8.0 — 2026-11-02

### Minor changes

- [a8c6ca7](https://github.com/imjlk/645-live/commit/a8c6ca71f42103bf364a625da2e755c464d1a742) Add ad skip tickets earned from attendance and limit point rewards by user start period.

## 1.7.1 — 2026-10-30

### Patch changes

- [9f1467d](https://github.com/imjlk/645-live/commit/9f1467d7d093614db1fc38d4e644af27b216f938) Improve ad completion handling during long viewing sessions and delayed returns, and clarify messages when an ad cannot open.

## 1.7.0 — 2026-10-30

### Minor changes

- [7edb57d](https://github.com/imjlk/645-live/commit/7edb57daf998bcbc876373e0766da4df9d7592cb) Add daily generation progress to attendance and preserve continuation progress across days. Keep existing attendance completions and support older clients during rollout. Separate reporting for the updated experience.

## 1.6.1 — 2026-10-30

### Patch changes

- [43ed82f](https://github.com/imjlk/645-live/commit/43ed82f919b3608f3e1185d77422c775336bcafe) Add bundle-local continuation and optional telemetry controls while retaining the current defaults. Include immediate ad requests in reporting and accept bounded client policy updates in private metrics. Keep exposure eligibility consistent across cohorts and include successful rewards without provider payment timestamps in reporting.

## 1.6.0 — 2026-10-30

### Minor changes

- [2b77b97](https://github.com/imjlk/645-live/commit/2b77b977728b262bcf7cc14f15d7acaf78a25410) Update generation continuation intervals and returning-user daily behavior. Add scoped progress tracking, event reporting, and aggregate comparison tools.
  
  Add private TrailBase event collection and saved-query templates. Deploy the backend analytics migration and WASM before releasing the updated bundle.

## 1.5.3 — 2026-10-29

### Patch changes

- [27093e4](https://github.com/imjlk/645-live/commit/27093e4c5aa21aabfa83b51824bbafd3a79b258b) Update Apps in Toss SDK to 2.10.13 and the shared TrailBase kit to ae94308. Validate client types, tests, the RN bundle and Rust guest compatibility before rollout.

## 1.5.2 — 2026-10-05

### Patch changes

- [fe8b9e2](https://github.com/imjlk/645-live/commit/fe8b9e2bb1d52620cc634220dc987436b1732ed7) Keep shopping recommendations visible when reopening the generator, restore a compact live preview, and open focused number statistics from recent generation entries.
- [69d9953](https://github.com/imjlk/645-live/commit/69d99538601af64b507c4dfa49704822cf73cf43) Keep number creation and saving next to the number board, condense statistics and secondary actions, and move personal comparisons into recent history.
- [e8f0a4d](https://github.com/imjlk/645-live/commit/e8f0a4d08068adf69240f591dff3a56fecd6800b) Open previous draw comparisons as a native detail page, preserve the selected round when returning from statistics, and condense live-screen navigation controls.
- [ffe8586](https://github.com/imjlk/645-live/commit/ffe858665802ddb1e8efb1bbabaf44e90a21db9b) Open number statistics consistently across generation, saved entries, live counts, and draw results. Separate lifetime actual draw totals from round-specific community generation counts and share cached public totals across all numbers.
- [ab00896](https://github.com/imjlk/645-live/commit/ab0089660e0b6a228a0263a7cf37e025f8e41346) Use the standard short shopping commission disclosure with a separate ad badge and compact text above the product.
- [8d5f43d](https://github.com/imjlk/645-live/commit/8d5f43dc0f7b83d2d209d960bed59875c801d488) Keep the generation action ahead of optional saved-combination details. Add optional, disclosed shopping recommendations after the existing home attendance area and near the top of previous-round results. Reuse an expiring catalog across screens, measure visible product cards separately from SDK ads, and isolate navigation failures from lottery features. Recommendations remain operator-controlled and disabled until the approved channel and valid issued links are configured.

## 1.5.1 — 2026-10-05

### Patch changes

- [6e70257](https://github.com/imjlk/645-live/commit/6e70257d6efa6f40c6564dfdfd3d088e7f6e3920) Add opt-in, identity-free server bootstrap stage timing through `TRAILBASE_BOOTSTRAP_TIMING=true`, defaulting to off. Preserve the existing internal auth origin, verified-account reuse, previous-secret recovery, and miniapp response contract. The TrailBase server must be redeployed before collecting timings; turn diagnostics off after a bounded measurement window.

## 1.5.0 — 2026-10-03

### Minor changes

- [e13cfba](https://github.com/imjlk/645-live/commit/e13cfbad8301adf7b13102381932f652a3ca4109) Add versioned conversion and performance diagnostics, unread saved-result return links, and local same-round combination comparisons. Start public context and session loading independently while preserving ad-policy readiness and fresh post-mutation revalidation. Add private read-only operational views and a snapshot reporting command for promotion budgets, payout states, and result notifications.
  
  Keep generated insight and saved-comparison component identities distinct to prevent duplicate-key reconciliation warnings after generation.
  
  Measure feature-ad dialog opportunities and cancellations, preserving one attempt identity through the subsequent ad request.
  
  Request native miniapp reviews after repeated successful saves or a viewed saved result, with local fatigue limits and foreground/overlay guards. Keep requests independent of rewards, rating values, and core task completion. Correct partial startup failure handling and retained-tab result/ad visibility.

## 1.4.3 — 2026-10-03

### Patch changes

- [610718e](https://github.com/imjlk/645-live/commit/610718e8c3ae1ba68c45af2163ea2e9b9d64ca75) Place the generator banner before the attendance entry. Retain requested banner instances for up to one minute while their screen is inactive, reducing redundant reloads on quick returns while keeping SDK-managed refresh and impression tracking.
  
  Keep a filled SDK banner visible when a refresh cannot fill or fails, and release inactive slots after the retention window. Unvisited placements and changed groups still wait for actual viewport entry before requesting an ad.

## 1.4.2 — 2026-10-03

### Patch changes

- [d1a695f](https://github.com/imjlk/645-live/commit/d1a695fd2a35a8df2c8edb444864f37ac15c82a0) Streamline the generator's result, statistics, attendance and banner flow. Remove the optional ad-supported five-combination action and its batch state.
  
  Show a compact public-registration receipt only after a successful generation response, independently of live-feed pagination. Place one generation-statistics entry beside a short hint using already subscribed community counts, with accurate local patterns when counts are unavailable.
  
  Keep recent combinations as a secondary link and clarify attendance actions before generation, after generation and after check-in.

## 1.4.1 — 2026-10-03

### Patch changes

- [dcb2555](https://github.com/imjlk/645-live/commit/dcb2555d5596d1015fe8d6958e258f1adeba6afe) Focus the miniapp's insights on generated combinations, move generation statistics into a native stack screen, and add card and inline banners between analytical sections. Preserve the originating tab and selected result round when returning.
  
  Add generation-statistics entry points and varied combination previews using already subscribed counts and local calculations, without fetching extra data for each generated combination. Use consistent generation-statistics terminology throughout the miniapp.
  
  Align live-feed navigation actions and use the registered app icon in the native header.
  
  Request banner ads only when their slots enter the viewport and load full-screen ads only after an explicit choice. Add an optional ad-supported five-combination flow with paced server writes, progress feedback, and ad-free retries of unfinished batches. Clarify feature continuation benefits and distinguish banner requests, viewable impressions, and batch completion in analytics.

## 1.4.0 — 2026-10-02

### Minor changes

- [2aeddf5](https://github.com/imjlk/645-live/commit/2aeddf53cab1c2fa9248969c413bc0c6b0a8709e) Add separate generated-number and QR-scan insights with per-round rankings, frequency comparisons, number details, co-occurring pairs, combination patterns, hourly activity, and saved-number context.
  
  Provide custom settings and analysis from the first use. Replace expiring feature passes with continuation ads after a random 3–15 detail actions, while keeping generation ads and rewarded attendance restoration separate. Preserve the selected round when returning from its analysis.
  
  Update the shared kit and enable anonymous session restoration with official token refresh, account identity revalidation, and cancellation-aware bootstrap. Existing user storage namespaces remain compatible.
  
  Pin the private mTLS proxy deployment to the latest released image, using its verified multi-platform digest.
  
  Bound cumulative analysis load with a 15-second snapshot cache. Keep historical filters and return navigation consistent, and preserve draw results when optional analysis data is unavailable.

## 1.3.1 — 2026-09-24

### Patch changes

- [655c4c7](https://github.com/imjlk/645-live/commit/655c4c72edeeed65fd0c8f9e2200d9df31d7b568) Update shared client adapters and server helpers, including promotion response validation and the private proxy image. Require rewarded ads for attendance restoration, surface the restore opportunity before check-in, and keep published saved rounds in the completed-draw view while data loads or fails. Clarify that custom options apply to the next generation and let users save recent numbers directly from their list with a warning before unsaved history rolls off.

## 1.3.0 — 2026-09-22

### Minor changes

- [786bb43](https://github.com/imjlk/645-live/commit/786bb4391c609767a1582dcf54d2fafa5b3a047d) Add round-based saved result browsing, recent generation recovery, persisted display preferences, and contextual action errors. Introduce a first-save TDS notification prompt connected to functional result notifications, improve attendance guidance and generation pacing, and measure the generation-to-save funnel while preserving the saved-screen banner placement.

## 1.2.3 — 2026-09-21

### Patch changes

- [c8c223b](https://github.com/imjlk/645-live/commit/c8c223b7b551840156263b9547c20d30d8558ba3) 출석 복구의 기존 완료·재처리 상태를 구분하고, 광고 미완료 시 복구를 차단합니다. 출석 포인트의 처리 중 상태를 자동 확인하며 적립 완료 항목의 지급 확인 버튼을 제거합니다.

## 1.2.2 — 2026-09-21

### Patch changes

- [8652570](https://github.com/imjlk/645-live/commit/8652570ffe0422f2d32ada477894b6358c60ed2e) 광고를 지원하는 스크롤 영역에서만 배너를 표시하고, 화면 이동과 광고 로드 상태에 대한 회귀 검증을 추가했습니다.
- [9ff3ca2](https://github.com/imjlk/645-live/commit/9ff3ca2666375579b4eb684e85a245139777797d) 광고의 실제 노출, 완료·실패와 번호 생성 재개를 광고 위치 및 노출 정책별로 측정합니다. 분석 전송 실패는 앱 이용에 영향을 주지 않습니다.

## 1.2.1 — 2026-09-20

### Patch changes

- [7646612](https://github.com/imjlk/645-live/commit/7646612fefc7af890b75800dedf427873397cfc4) 이전 회차 결과 확인 화면에서 앱 오류가 발생할 수 있던 카드형 광고를 제거했어요. 결과 화면은 광고 없이 그대로 이용할 수 있고, 생성 화면 인라인 광고와 보관함 카드 광고는 유지돼요.

## 1.2.0 — 2026-09-20

### Minor changes

- [d18105e](https://github.com/imjlk/645-live/commit/d18105e59d6f7c44cbc5c88da9acb42261b48bb4) 번호 생성 광고 시점이 바뀌었어요. 처음 5회 생성 후 광고 시청 상태로 전환되고, 이후에는 5~30회 사이의 무작위 간격으로 광고가 열려요. 생성 카운트는 기기에 저장되어 앱을 종료하고 다시 들어와도 이어서 유지됩니다.

### Patch changes

- [fa61717](https://github.com/imjlk/645-live/commit/fa61717b7f96ad5b37d0ed5098da6d42a9523c12) 출석 복구 광고는 오늘 아직 출석하지 않았을 때만 제공됩니다. 복구 광고를 보기 전에 오늘 출석을 먼저 완료한 날은 새 주기 시작으로 확정되어, 놓친 어제가 다시 이어지며 하루에 두 칸이 한 번에 채워지던 현상(연속 출석이 1에서 4로 건너뛰고 7일 보상이 앞당겨지던 상태)을 막습니다. 광고 시청 후 출석하는 순서는 기존처럼 하루에 한 칸씩 이어갑니다.
- [fa61717](https://github.com/imjlk/645-live/commit/fa61717b7f96ad5b37d0ed5098da6d42a9523c12) 광고·알림 브릿지가 Apps in Toss SDK 0.3 계약을 따릅니다. 광고 시청 완료 처리 중 정리 단계에서 오류가 발생해도 완료 결과가 유실되지 않고, 출석 포인트 지급은 서버의 3단계 지급 계약(거래 키 저장 → 실행 → 결과 확인)으로 중복 지급 없이 정산됩니다.
- [92f592d](https://github.com/imjlk/645-live/commit/92f592d16703a424a28b885d4d0d39c0fb4b77cd) 실시간 활동 피드에서 봇이 만든 번호도 다른 이용자와 같은 형식의 이름(예: "노랑공 7F3A")으로 표시돼요. 봇 전용 이름("빨강공 모모" 등)으로 구별되던 표시를 없애 자연스러운 활동으로 보이게 합니다.
- [2c18f13](https://github.com/imjlk/645-live/commit/2c18f13a780be6641fb3daa413af0f02f5871c44) 광고 배치가 바뀌었어요. 생성 화면의 카드형 광고는 보관함으로 이동하고, 생성 화면 자리에는 인라인 광고가 들어와요. 이전 회차 결과 확인 화면에는 추첨 번호 바로 아래에 카드형 광고가 새로 추가됐어요.

## 1.1.7 — 2026-09-15

### Patch changes

- [59739d3](https://github.com/imjlk/645-live/commit/59739d3eb97eb6cf7d6e9ceb50f7e539e9186f29) 이전 회차 결과를 실시간 화면의 바텀시트에서 확인할 수 있습니다. 생성 기록이 없는 회차와 통신 오류를 구분하고, 추첨 번호·보너스 번호에 따른 등수별 결과를 표시합니다. 번호 생성 버튼에 1초 대기 시간을 적용하고 서버의 연속 요청 제한도 맞췄습니다. 문의하기에는 지원 이메일을 안내합니다.
- [6f83be4](https://github.com/imjlk/645-live/commit/6f83be4b9a4430119d4e01e479b7cd108c6af727) 매주 토요일 오후 8시 구매 마감 후 생성 현황을 회차별 집계로 보관하고 실시간 집계를 새 회차로 전환합니다. 지난 회차의 공개 생성 내역과 요청 기록을 순차 정리하며, 기기 보관함과 출석·프로모션 지급 기록은 유지합니다. 개인정보 안내의 보관기간을 실제 정리 주기에 맞췄습니다.
- [5a88962](https://github.com/imjlk/645-live/commit/5a889624bfcc686210f34a57791d9e0e06010b74) 공개 생성 조합의 추첨 번호 일치 결과를 회차별로 확인하는 화면을 추가합니다. 실시간 화면에서 진입하고, 추첨 대기·비교 중·통계 없음 상태와 1~5등별 생성 건수를 구분합니다.

## 1.1.6 — 2026-09-15

### Patch changes

- [1a5bef7](https://github.com/imjlk/645-live/commit/1a5bef7c3f1ed563affce8cc815df9134be33f8e) 번호 생성 후 출석·목록 조회를 기다리지 않고 바로 다음 조합을 만들 수 있습니다. 회차 조회는 기존 데이터를 재사용하고 서버가 회차 변경을 알릴 때 갱신합니다. 광고 노출 간격은 기기에 저장해 10~50회마다 안내하며, 실시간 공유와 출석·포인트 검증은 서버에서 유지합니다.
- [3337b57](https://github.com/imjlk/645-live/commit/3337b571f9026c7b9f261fc36a9568952872ed17) 하단 탭을 고정하고 세 화면을 재사용해 스크롤 위치와 보관함 페이지를 유지합니다. 재방문을 포함한 이동 순서대로 뒤로가기가 작동하고, 열린 바텀시트부터 닫습니다. 실시간 화면을 미리 준비하고 첫 배치가 끝난 뒤 표시해 첫 이동 지연과 번호판의 레이아웃 흔들림을 줄였습니다. 탭을 떠날 때는 불필요한 목록 요청과 숫자 애니메이션을 중지하고, 카드 광고의 외곽선을 본문 여백에 맞췄습니다.

## 1.1.5 — 2026-09-14

### Patch changes

- [afc7174](https://github.com/imjlk/645-live/commit/afc71740ad2a304a3e535a6f98be41f97a2f43c3) 실시간 생성 현황을 1초 단위로 모아 갱신하고, 전체 조합 수와 1~45번 각 번호의 증가 애니메이션을 다음 갱신 전에 마치도록 개선했습니다. 이벤트가 몰려도 갱신을 계속 미루지 않으며 이전 내역을 읽는 위치를 유지합니다.

## 1.1.4 — 2026-09-14

### Patch changes

- [72d0fd0](https://github.com/imjlk/645-live/commit/72d0fd037ce2f34f7846de929eee7c9d9c416aed) 번호 만들기·실시간·보관함을 네이티브 내비게이션 스택으로 연결해 뒤로가기 시 이전 화면으로 돌아갑니다. 생성한 번호와 보관함 상태를 유지하고, 보이지 않는 화면의 광고와 바텀시트가 동작하지 않도록 조정했습니다.

## 1.1.3 — 2026-09-14

### Patch changes

- [1572f67](https://github.com/imjlk/645-live/commit/1572f671dee09d9139d2d1fa055d2cde2703abc5) 하단 탭바를 화면 가장자리에서 띄운 형태로 정돈하고, 큰 글씨 설정에서도 탭을 이동할 수 있도록 개선했습니다. 안내 메시지는 탭바 높이에 맞춰 표시합니다.
- [238d434](https://github.com/imjlk/645-live/commit/238d434565e5d47a6032d25a021692d7ef93a9bb) 앱인토스의 최신 출시 기준에 맞춰 기기 테마와 관계없이 미니앱을 라이트 모드로 표시합니다. 화면과 TDS 컴포넌트의 테마를 일치시켰습니다.

## 1.1.2 — 2026-09-14

### Patch changes

- [99c1cca](https://github.com/imjlk/645-live/commit/99c1cca702145146fa003d0c461bdf496b297f40) 저장된 인증 정보가 만료된 상태에서 앱을 다시 열 때 연결 오류로 번호를 만들지 못하던 문제를 수정했습니다.

## 1.1.1 — 2026-09-14

### Patch changes

- [3a1cb54](https://github.com/imjlk/645-live/commit/3a1cb54db6dc4297f416f057039a9c57942d2d1a) 연결 초기화 중 실행 오류가 발생하면 실패 단계를 확인할 수 있는 안내와 진단 코드를 표시합니다. 연결 실패 후 다시 시도할 수 있도록 요청 정리 과정도 보완했습니다.

## 1.1.0 — 2026-09-14

### Minor changes

- [e32ca60](https://github.com/imjlk/645-live/commit/e32ca60e620802e7c11080e6d5d560ef6280595d) 번호를 10~50회 생성할 때마다 무작위 시점에 광고를 보고 이어서 만들 수 있도록 개선했습니다. 생성 횟수는 서버에 보관하며, 광고를 불러오지 못하면 기본 번호 생성을 계속 이용할 수 있습니다.

### Patch changes

- [ecdf83f](https://github.com/imjlk/645-live/commit/ecdf83f6841b65209286c3f1e2912cf95b874099) 실시간 화면의 상단 여백을 다른 탭과 맞추고, 번호별 증가량과 전체 조합 수가 더 잘 보이도록 전환 효과를 개선했습니다.

## 1.0.0 — 2026-09-14

### Major changes

- [49abf83](https://github.com/imjlk/645-live/commit/49abf8302d3dfb9ee7d6bfde029c067d1c1e654f) 645 번호 생성기를 앱인토스에 출시합니다. 번호 생성과 기기 보관, 실시간 생성 현황, 추첨 결과 비교, 출석 및 광고 기능을 제공합니다.

### Patch changes

- [49abf83](https://github.com/imjlk/645-live/commit/49abf8302d3dfb9ee7d6bfde029c067d1c1e654f) 운영자가 지정한 테스트 계정에서 일일·7일 프로모션의 TEST 코드 호출을 검증할 수 있도록 설정 도구를 추가합니다. 출석 기록과 실제 지급 예산은 변경하지 않습니다.
- [49abf83](https://github.com/imjlk/645-live/commit/49abf8302d3dfb9ee7d6bfde029c067d1c1e654f) 보관함을 1,000개로 확대하고 목록을 20개씩 표시합니다. 보관함 상단 정렬을 맞추고 조합 분석에 통계 출처를 표시합니다.

