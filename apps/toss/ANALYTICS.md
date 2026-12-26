# Conversion and ad diagnostics

## Follow-up actions

SQL 34 groups the first generation attempt following the attendance button by
`attendance_free` (direct), `attendance_choice` (ad or ticket), or
`attendance_return` (return to generator). The latter two consume their
in-memory attribution once on the next main generation or ticket action within
60 seconds. Another sheet, a background transition, a different tab, account,
combination or round clears the attribution. The time limit applies to the
choice, never to viewing the ad. Outcome `ad_recovered` is a completed generation
but does not count as a new ad. A collision reports `ad_in_progress`.

The results prompt records `generator` and `live` separately. An impression
requires 50% visibility for a second or a tap. An open does not mark a result
read. The visible saved summary still owns that observation. Both additions
require the server's `followUpMetrics` flag to avoid submitting unsupported
events to an older server.

## Seven-day UX experiments

The [rollout and reporting guide](../../docs/operations/toss-ux-experiments.md) covers ten concurrent miniapp tests and a separate web entry test. They share one server-defined 168-hour window. Each eligible test has a stable assignment and its own outcome window. SDK events `lotto_ux_exposed` and `lotto_ux_outcome` carry bounded experiment labels, cohort day, primary outcome flag and elapsed time. SDK ad events can include `ux_revision` and `ux_flags` in [UX_TESTS order](../../packages/lotto-core/src/ux-week.ts). Each character represents control (C), treatment (T) or no exposure (-). Shopping is excluded from these tests and contribution calculations.

The authenticated `/api/app/v1/metrics/ux` route records test exposures, first outcomes and repeated activity in the separate analytics database. The server derives the arm from the authenticated principal. It records each actual ad impression or generation once, even when several tests overlap. The legacy generation-ad payload remains unchanged. The [weekly export](../../services/trailbase/sql/15-ux-week-export.sql) uses export-local visitor numbers and excludes internal account keys, draw rounds and combinations. Share-link requests, landings and generation after landing have separate counters. A resolved share request does not prove delivery.

## Optional shopping recommendations

`lotto_shopping_viewed`, `lotto_shopping_clicked`, `lotto_shopping_opened`, and `lotto_shopping_open_failed` use bounded `placement` (`generator` or `previous_results`), `product_id`, and `app_version`. No affiliate URL, product title, user identity or purchase data enters event parameters. Local preview does not send production events.

Viewed means at least half of the card was visible for 500 ms on the active, focused foreground screen, counted once per product and mounted placement. Mounted/offscreen cards are not impressions. Opened means the native URL-opening promise resolved; it does not prove the shopping destination loaded, a purchase occurred, or commission was earned. Measure confirmed purchases/commission separately in Sharelink, using registered placement-specific subTags when links are issued. These events never join the SDK ad completion denominator or the app's primary lottery conversion.

Use the existing Apps in Toss event logger. Never reinitialize the SDK logger or mirror individual analytics events into the product database. Local preview prints sanitized events to the console without sending production events. The sandbox SDK also prints logs; production collection must be confirmed in the console after deployment.

## Product conversions

After check-in, filter `lotto_generation_cta_viewed` and `lotto_generation_cta_clicked` by `source=attendance`. A tap can return to the generator to choose an ad or a ticket. Count successful follow-up generations separately with `services/trailbase/sql/33-after-attendance.sql`. Compare complete post-release days to an equal pre-release period. Verify actual ad revenue and purchase results separately. The product link can show a price, but `purchase_cta_viewed` still measures only the purchase button on the product page.

Suggested primary conversion: `lotto_combination_saved`. Supporting conversions: `lotto_generation_succeeded` and `lotto_saved_results_viewed`. Revisit activity is a separate console metric. Verify the current console settings before changing them; metric changes take effect the following day.

The console uses these three conversions, with saving as the representative conversion and the existing seven-day revisit definition for activity. Do not filter the core definitions by app version; compare versions in diagnostics instead. When an event is missing from the metric picker, check the full event inventory and load more picker entries before treating it as absent.

Statistics consumption: `lotto_insights_viewed`, `lotto_insights_detail_viewed`, and `lotto_insights_patterns_viewed`. Only a completed feature action records the corresponding detail/pattern event; dismissing an ad prompt does not. Screen visibility and stable selection keys prevent render-driven duplicates.

All app-owned product and ad events include a bounded `app_version`. Core generation, save and result conversion events expose only a bounded `source`. Performance events additionally project the allowed stage, outcome and bounded duration. Ad events project placement, format, policy, attempt-local flow ID, outcome and entry point. Never add credentials, account IDs, generated combinations or raw errors to these payloads. The SDK manages its own anonymous identity.

## Separate denominators

Full-screen attempts: `lotto_ad_cta_viewed` → `lotto_ad_requested` → `lotto_ad_shown` → `lotto_ad_completed` → `lotto_ad_settled`. Feature-ad dialogs record the CTA only after the TDS enter callback and pass the same attempt to the ad controller. Declining records `settled` with `outcome=declined`, without requesting an ad; abandoning the prompt records `prompt_canceled`. Resolve a reserved attempt's format from `session_started` by `flow_id`; an earlier CTA/request has `format=unknown`. Group by placement and resolved format, deduplicate attempt-local `flow_id`, and report no-fill/failure separately. Rewarded completion and interstitial completion do not mean the same reward behavior.

`lotto_ad_feature_outcome` separately records whether the requested feature continued, failed or was abandoned after the ad flow returned. Ad settlement and the feature action are separate stages; an already settled ad cannot suppress the later feature outcome. Retained tabs use their navigation focus as well as native screen visibility for result impressions and banner requests.

Banners: `lotto_ad_banner_slot_viewed` → `lotto_ad_banner_requested` → `lotto_ad_banner_rendered` → `lotto_ad_banner_viewable`; SDK impression and click callbacks remain separate events. Rendering is not proof of viewability. A banner request denominator cannot explain the percentage of visitors who completed a full-screen ad.

Use the [WebView banner SDK](https://developers-apps-in-toss.toss.im/documentation/common/monetization/iaa/web-banner) impression callback for observed impressions. A retained slot can show new creatives through SDK refresh. Each new SDK request receives an independent, app-generated flow ID with `entry_point=banner_refresh` after the first fill. Only the initial mount produces a slot request. Deduplicate callbacks within a fill. The last 32 SDK request IDs remain in memory for that slot and never enter telemetry. Missing metadata falls back to the original slot flow.

Compare versions with the same window and traffic mix. Confirm delivery before interpreting missing events as zero conversions. Measure ad opportunity among visitors, completion among shown ads, successful generation after settlement, save conversion, and return visits together.

## Ad skip tickets

A ticket replaces one full-screen ad. It creates no ad session, SDK event, impression, completion or revenue, and never counts toward the ad daily cap or cooldown. A feature prompt settled with a ticket records `lotto_ad_settled` with `outcome=ad_skip_ticket` and no `requested`/`shown`/`completed`; exclude that outcome from ad completion and revenue denominators and use it only for the ad-versus-ticket choice ratio. `lotto_ad_skip_redeemed` (source = placement: `generation_continue`, `custom` or `report`) is sent once per charged ticket; free or already-resolved receipts and retries of the same request are not counted. Grant volume, balance distribution and redemption totals come from the private server tables (`ad_skip_ticket_grants`, `ad_skip_ticket_wallets`, `ad_skip_ticket_redemptions`), never from client events. No identities, request IDs, receipts or balances enter event parameters.

## Validation

1. In local preview, generate, save and open statistics. Inspect `[lotto analytics]` entries and their version/source.
2. In a sandbox build, verify the native event logs for the same actions, including canceling a feature ad.
3. After deployment, verify actual production collection and the selected console conversions. Keep the SDK's native ad viewability/refresh behavior.

Official references: [event logging](https://developers-apps-in-toss.toss.im/documentation/sdk/domains-api/analytics/analytics.log), [conversion metrics](https://developers-apps-in-toss.toss.im/guide/analytics/conversion-metrics).

## Result return links

A saved-result route accepts `/saved?round=<draw-round>&entry=notification`. The worker supplies `context.round`. The [console guide](https://developers-apps-in-toss.toss.im/guide/marketing/smart-message) supports custom parameters in a specific screen destination. Validate `saved?round={{round}}&entry=notification` with the approved template in an authorized test before relying on it. The payload alone cannot change a fixed home link.

The approved functional template was verified on 2026-12-27 KST. It opens the home route (intoss://645-live/). Keep the home unread-result entry for direct visits and legacy links. Count a targeted entry only when the saved route receives a valid round and notification entry. Do not change a template or request new consent implicitly during a code release. Verify the actual approved template before dispatch and test any proposed destination using the supported console workflow.

Home returns use the existing saved tab and record `lotto_results_return_opened`. A round-targeted notification entry records `lotto_notification_result_opened`. Result viewing requires the summary to be at least half visible for one second on an active screen, including when it is below a banner. Read markers persist with each local saved combination, reopen after draw corrections, and do not suppress newly saved combinations. An absent local round is explained without showing a different round as the requested result.

## Native review requests

The official `requestReview()` SDK owns the rating UI. Consider a request after the third saved combination or an actually viewed saved-result summary, once the completed action has settled. Skip local preview, sandbox, unsupported SDKs, hidden tabs, background transitions and conflicting dialogs. Requests are limited to once per app session and once every 30 days per installation. They never depend on a winning rank, reward, or expected rating.

`lotto_review_requested` records the SDK invocation with source `save` or `results`. It does not mean the UI appeared or a review was submitted: SDK fatigue rules and existing reviews can suppress the UI, and the SDK does not expose rating/submission status. A request failure must not change the completed save/result action. See the [official review guide](https://developers-apps-in-toss.toss.im/documentation/common/growth/review).

## Performance

`lotto_performance` records the bounded stage, outcome and duration in milliseconds, with source and app version. Stages cover public context, restored/bootstrap session, first generator readiness, tab tap-to-layout, first statistics fetch per query, and live stream reconnection. No raw exception or network URL is transmitted. Only compare `outcome=ready` when calculating successful-load p50/p95; canceled, failed and 120-second-capped samples must be considered separately.

Initial context and authentication start independently. Private state and the local collection load independently after authentication, while the feed is loaded once by its existing subscription effect. Generation stays disabled until the private ad policy/counter is available. Private refreshes share one in-flight request to avoid bootstrap/foreground duplicates. Mutation settlement waits for an older in-flight read and then requires a fresh read.

The cold-start regression fixture holds both the initial feed and private ad configuration. It proves generation is blocked before policy and becomes ready before the feed reply; it does not establish physical-device latency. Measure iOS/Android cold launch, the first tab switch, background/foreground, offline recovery and font scaling in the test build before release.
