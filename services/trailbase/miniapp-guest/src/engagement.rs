use crate::{attendance, attendance_rewards, auth, body, db, lotto, settings};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use trailbase_guest_common::{
    apps_in_toss_messages as messages, apps_in_toss_proxy as proxy, promotion_rewards as rewards,
    responses::*,
    reward_cohorts::{self as cohorts, PointEligibility, PointWindowStatus},
    session::hmac_hex,
};
use trailbase_wasm::{
    db::{Transaction, Value},
    http::Request,
};

pub fn kst_day(now: i64) -> i64 {
    (now + 32_400_000).div_euclid(86_400_000)
}
pub(crate) fn notification_template() -> Option<String> {
    if settings::string_or("AIT_NOTIFICATIONS_ENABLED", "false") != "true"
        || settings::string("MTLS_PROXY_URL").is_none()
        || settings::string("AIT_IDENTITY_ENCRYPTION_KEY").is_none()
    {
        return None;
    }
    settings::string("AIT_RESULT_TEMPLATE_CODE")
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AttendanceEnrollment {
    experiment: String,
}
pub(crate) async fn attendance_enroll(req: &mut Request) -> ApiResult<Json> {
    let input: AttendanceEnrollment = body(req).await?;
    if input.experiment != attendance::EXPERIMENT
        && input.experiment != attendance::CURRENT_EXPERIMENT
    {
        return Err(bad_request(
            "INVALID_EXPERIMENT",
            "출석 정보를 다시 확인해 주세요.",
        ));
    }
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    if input.experiment == attendance::CURRENT_EXPERIMENT {
        attendance::enroll_current(&mut tx, &user.id, now)?;
    } else {
        attendance::enroll(&mut tx, &user.id, now)?;
    }
    db::tx_commit(&mut tx)?;
    let mut state = attendance_status(req).await?;
    // Old bundles can still open after an update. Never downgrade an earned v4
    // attendance requirement, but return the handshake version they understand.
    state["attendanceExperiment"] = json!(input.experiment);
    Ok(state)
}
pub(crate) async fn attendance_status(req: &mut Request) -> ApiResult<Json> {
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    let mut state = attendance::status(&mut tx, &user.id, now)?;
    let config = attendance_rewards::current();
    // Reconcile today's check-in and recently completed cycles once (idempotent).
    attendance_rewards::sync_attendance(&mut tx, &user.id, &config, now)?;
    let rewards = attendance_rewards::status(&mut tx, &user.id, &config, now)?;
    let test_enabled = crate::promotion_test::enabled_for(&user.id, now);
    let template = notification_template();
    let opted = if let Some(code) = &template {
        !db::tx_query(&mut tx,"SELECT 1 FROM notification_template_agreements WHERE user_id=?1 AND template_code=?2 AND status='OPTED_IN'",&[Value::Blob(user.id.clone()),Value::Text(code.clone())])?.is_empty()
    } else {
        false
    };
    let first_day = !db::tx_query(
        &mut tx,
        "SELECT 1 FROM ait_lotto_profiles p WHERE p.user_id=?1 AND p.created_at>=?2 AND NOT EXISTS (SELECT 1 FROM ait_lotto_generation_requests g WHERE g.user_id=p.user_id)",
        &[Value::Blob(user.id.clone()), Value::Integer(attendance_rewards::kst_day_start(kst_day(now)))],
    )?.is_empty();
    // The random suffix of the account UUID provides a stable split independent of ad cadence.
    let arm = first_day.then(|| {
        if user.id.last().is_some_and(|byte| byte & 1 == 1) {
            "six_numbers"
        } else {
            "control"
        }
    });
    state["engagementStudy"] = json!({"firstGenerationCopy":arm});
    if opted {
        let rows = db::tx_query(
            &mut tx,
            "SELECT round FROM ait_lotto_result_watches WHERE user_id=?1 AND round BETWEEN ?2-1 AND ?2",
            &[
                Value::Blob(user.id.clone()),
                Value::Integer(lotto::target_round(now)),
            ],
        )?;
        state["watchedResultRounds"] = json!(
            rows.iter()
                .map(|row| db::integer(&row[0], "round"))
                .collect::<ApiResult<Vec<_>>>()?
        );
    }
    let window_ended =
        rewards["rewardPolicy"]["pointWindow"]["status"] == json!(PointWindowStatus::Ended);
    let mut promotions = vec![];
    for kind in [Kind::Daily, Kind::Weekly] {
        let period = period_for(&mut tx, &user.id, kind, kst_day(now))?;
        let existing = if let Some(period) = period {
            existing_claim(&mut tx, &user.id, kind, period)?
        } else {
            None
        };
        if let Some(r) = existing {
            promotions.push(claim_view(&r, kind.as_str(), period, now)?);
            continue;
        }
        let snapshot = match (&config.cohort, period) {
            (Some(_), Some(period)) => attendance_rewards::eligibility_for(
                &mut tx,
                &user.id,
                kind.reward_kind(),
                kind.start(period),
                period,
            )?,
            _ => None,
        };
        // With a cohort policy only a stored snapshot is claimable, at its own amount;
        // otherwise the current campaign is shown. Without any campaign there is no
        // promised amount, so it is null rather than a fixed fallback.
        let campaign = match &snapshot {
            Some(e) => Some(snapshot_campaign(&mut tx, e, now)?),
            None => active_campaign(&mut tx, now, kind)?,
        };
        let claimable = config.cohort.is_none() || snapshot.is_some();
        let ended = config.cohort.is_some() && snapshot.is_none() && window_ended;
        let mut already = false;
        if let (Some(_), Some(period), true) = (&campaign, period, claimable) {
            already = reserved_period(&mut tx, &user.id, kind, period)?;
        }
        let expired = snapshot
            .as_ref()
            .is_some_and(|e| !e.first_claim_open_at(now));
        let available = campaign.as_ref().is_some_and(|c| c.available) && !ended;
        let eligible = claimable && period.is_some() && available && !already && !expired;
        let status = if already {
            Some("already_claimed")
        } else if expired {
            Some("claim_expired")
        } else if ended {
            Some("window_ended")
        } else {
            None
        };
        promotions.push(json!({"kind":kind.as_str(),"periodDay":period,"campaignId":campaign.as_ref().map(|c|c.id.clone()),"claimId":null,"amount":campaign.as_ref().map(|c|c.amount),"eligible":eligible,"status":status,"available":available,"unavailableReason":campaign.as_ref().and_then(|c|c.unavailable).filter(|_|!ended),"claimDeadlineAt":snapshot.as_ref().map(|e|e.claim_deadline_at)}));
    }
    // Keep older and legacy claims discoverable after midnight, budget exhaustion or deletion of a campaign.
    let rows = db::tx_query(
        &mut tx,
        "SELECT status,id,campaign_id,reward_amount,created_at,provider_transaction_key,source_type,source_id FROM promotion_reward_ledger WHERE user_id=?1 AND source_type IN ('ait_lotto_attendance','ait_lotto_attendance_daily','ait_lotto_attendance_weekly') ORDER BY created_at DESC LIMIT 20",
        &[Value::Blob(user.id)],
    )?;
    let history = rows
        .iter()
        .filter(|r| {
            !promotions.iter().any(|p| {
                p["claimId"].as_str()
                    == match &r[1] {
                        Value::Text(s) => Some(s.as_str()),
                        _ => None,
                    }
            })
        })
        .map(|r| {
            let source = db::text(&r[6], "source")?;
            claim_view(
                r,
                if source.ends_with("_daily") {
                    "daily"
                } else if source.ends_with("_weekly") {
                    "weekly"
                } else {
                    "legacy"
                },
                db::nullable_text(&r[7])?.and_then(|p| p.parse().ok()),
                now,
            )
        })
        .collect::<ApiResult<Vec<_>>>()?;
    state["notificationTemplateCode"] = json!(template);
    state["notificationsEnabled"] = json!(opted);
    state["promotions"] = json!(promotions);
    state["promotionHistory"] = json!(history);
    state["promotionTestEnabled"] = json!(test_enabled);
    state["adSkips"] = rewards["adSkips"].clone();
    state["rewardPolicy"] = rewards["rewardPolicy"].clone();
    state["checkInDayGuard"] = json!(true);
    if config.window_start == attendance_rewards::WindowStart::FirstCheckIn {
        if let Some(policy) = &config.cohort {
            state["rewardPolicy"]["program"] =
                program_notice(&mut tx, now, policy.new_user_cutover_at)?;
        }
    }
    db::tx_commit(&mut tx)?;
    Ok(state)
}
pub(crate) async fn check_in(req: &mut Request) -> ApiResult<Json> {
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    let day = kst_day(now);
    // Only recovery requests carry this fence. Legacy requests retain the
    // existing behavior, and a delayed retry cannot check in on another day.
    if let Some(expected) = req.query_param("expectedDay") {
        let expected: i64 = expected
            .parse()
            .map_err(|_| bad_request("INVALID_DAY", "요청 내용을 확인해 주세요."))?;
        if expected != day {
            return Err(conflict(
                "ATTENDANCE_DAY_CHANGED",
                "출석 정보를 다시 확인해 주세요.",
            ));
        }
    }
    attendance::require_check_in(&mut tx, &user.id, now)?;
    let inserted = db::tx_execute(
        &mut tx,
        "INSERT OR IGNORE INTO ait_lotto_attendance(user_id,day,created_at) VALUES (?1,?2,?3)",
        &[
            Value::Blob(user.id.clone()),
            Value::Integer(day),
            Value::Integer(now),
        ],
    )?;
    let mut state = attendance::status(&mut tx, &user.id, now)?;
    // Tickets are granted with the accepted check-in, independent of any Toss
    // promotion call; the point condition is only snapshotted here.
    let config = attendance_rewards::current();
    attendance_rewards::sync_attendance(&mut tx, &user.id, &config, now)?;
    let rewards = attendance_rewards::status(&mut tx, &user.id, &config, now)?;
    state["replayed"] = json!(inserted == 0);
    state["adSkips"] = rewards["adSkips"].clone();
    db::tx_commit(&mut tx)?;
    Ok(state)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Agreement {
    template_code: String,
    result: String,
}
pub(crate) async fn agreement(req: &mut Request) -> ApiResult<Json> {
    let input: Agreement = body(req).await?;
    if notification_template().as_deref() != Some(input.template_code.as_str()) {
        return Err(conflict(
            "NOTIFICATIONS_UNAVAILABLE",
            "알림을 준비 중이에요.",
        ));
    }
    let result = messages::NotificationAgreementResult::parse(&input.result)?;
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    let record = messages::upsert_notification_template_agreement_tx(
        &mut tx,
        &user.id,
        &input.template_code,
        result,
        "apps-in-toss-sdk",
        now,
    )?;
    if record.status == "OPTED_OUT" {
        db::tx_execute(
            &mut tx,
            "DELETE FROM ait_lotto_result_watches WHERE user_id = ?1",
            &[Value::Blob(user.id.clone())],
        )?;
        db::tx_execute(
            &mut tx,
            "UPDATE message_outbox SET status = 'CANCELLED', updated_at = ?2 WHERE user_id = ?1 AND status = 'READY'",
            &[Value::Blob(user.id), Value::Integer(now)],
        )?;
    }
    db::tx_commit(&mut tx)?;
    Ok(json!({"status":record.status}))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Watch {
    round: i64,
}
pub(crate) async fn cancel_watch(req: &mut Request) -> ApiResult<Json> {
    let input: Watch = body(req).await?;
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    // Only a pending registration can be cancelled here, never an in-flight delivery.
    if !db::tx_query(
        &mut tx,
        "SELECT 1 FROM lotto_draw_results WHERE round=?1",
        &[Value::Integer(input.round)],
    )?
    .is_empty()
    {
        return Err(conflict(
            "RESULT_READY",
            "이미 결과가 발표되어 발송 중일 수 있어요.",
        ));
    }
    db::tx_execute(
        &mut tx,
        "DELETE FROM ait_lotto_result_watches WHERE user_id=?1 AND round=?2",
        &[Value::Blob(user.id), Value::Integer(input.round)],
    )?;
    db::tx_commit(&mut tx)?;
    Ok(json!({"cancelled":true}))
}

pub(crate) async fn watch_result(req: &mut Request) -> ApiResult<Json> {
    let input: Watch = body(req).await?;
    let code = notification_template()
        .ok_or_else(|| conflict("NOTIFICATIONS_UNAVAILABLE", "알림을 준비 중이에요."))?;
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    if input.round < lotto::target_round(now) - 1 || input.round > lotto::target_round(now) {
        return Err(bad_request(
            "INVALID_ROUND",
            "이번 회차의 결과 알림을 신청할 수 있어요.",
        ));
    }
    if db::tx_query(&mut tx,"SELECT 1 FROM notification_template_agreements WHERE user_id = ?1 AND template_code = ?2 AND status = 'OPTED_IN'",&[Value::Blob(user.id.clone()),Value::Text(code)])?.is_empty(){return Err(forbidden("AGREEMENT_REQUIRED","결과 알림 수신에 먼저 동의해 주세요."));}
    let result_ready = !db::tx_query(
        &mut tx,
        "SELECT 1 FROM lotto_draw_results WHERE round = ?1",
        &[Value::Integer(input.round)],
    )?
    .is_empty();
    if !result_ready {
        db::tx_execute(
            &mut tx,
            "INSERT OR IGNORE INTO ait_lotto_result_watches(user_id,round,created_at) VALUES (?1,?2,?3)",
            &[
                Value::Blob(user.id),
                Value::Integer(input.round),
                Value::Integer(now),
            ],
        )?;
    }
    db::tx_commit(&mut tx)?;
    Ok(json!({"watching":!result_ready,"resultAvailable":result_ready}))
}

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Daily,
    Weekly,
}
impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Daily => "daily",
            Self::Weekly => "weekly",
        }
    }
    pub(crate) fn reward_kind(self) -> &'static str {
        match self {
            Self::Daily => attendance_rewards::DAILY_KIND,
            Self::Weekly => attendance_rewards::WEEKLY_KIND,
        }
    }
    fn source(self) -> &'static str {
        match self {
            Self::Daily => "ait_lotto_attendance_daily",
            Self::Weekly => "ait_lotto_attendance_weekly",
        }
    }
    fn start(self, end: i64) -> i64 {
        if self == Self::Daily { end } else { end - 6 }
    }
}
pub(crate) struct Campaign {
    pub id: String,
    code: String,
    pub amount: i64,
    pub available: bool,
    /// Why an existing campaign cannot pay now: budget_exhausted, ended or paused.
    pub unavailable: Option<&'static str>,
}

// Display-only projection. Personal eligibility snapshots, claims, enrollment and
// payout rules retain their original amounts and dates, including prior streak days.
fn program_notice(tx: &mut Transaction, now: i64, starts_at: i64) -> ApiResult<Json> {
    let mut offers = vec![];
    if now >= starts_at {
        for kind in [Kind::Daily, Kind::Weekly] {
            // Prefer the same active campaign as active_campaign. If it cannot pay,
            // retain its current reason instead of advertising a historical claim.
            // Exclude drafts, future offers and campaigns ending before this program.
            let rows = db::tx_query(
                tx,
                "SELECT reward_amount,status,ends_at<=?1,(budget_limit_amount >= reward_amount + coalesce((SELECT reserved_amount FROM ait_lotto_promotion_usage WHERE campaign_id=c.id),0) AND (max_grant_count IS NULL OR max_grant_count > coalesce((SELECT grant_count FROM ait_lotto_promotion_usage WHERE campaign_id=c.id),0))) FROM promotion_campaigns c WHERE feature_key=?2 AND status IN ('ACTIVE','PAUSED','ENDED','EXHAUSTED') AND starts_at<=?1 AND ends_at>?3 ORDER BY (status='ACTIVE' AND ends_at>?1) DESC,starts_at DESC,id DESC LIMIT 1",
                &[
                    Value::Integer(now),
                    Value::Text(kind.source().into()),
                    Value::Integer(starts_at),
                ],
            )?;
            let (amount, unavailable) = match rows.first() {
                Some(r) => (
                    Some(db::integer(&r[0], "amount")?),
                    if !promotions_configured() {
                        Some("paused")
                    } else {
                        campaign_unavailable(
                            &db::text(&r[1], "status")?,
                            true,
                            db::integer(&r[2], "ended")? == 1,
                            db::nullable_integer(&r[3])? == Some(1),
                        )
                    },
                ),
                None => (None, None),
            };
            offers.push(json!({"kind":kind.as_str(),"amount":amount,"available":amount.is_some() && unavailable.is_none(),"unavailableReason":unavailable}));
        }
    }
    Ok(json!({"startsAt":starts_at,"started":now>=starts_at,"rewards":offers}))
}
pub(crate) fn identity(tx: &mut Transaction, user: &[u8], scope: &str) -> ApiResult<String> {
    let rows = db::tx_query(
        tx,
        "SELECT anonymous_hash_hmac FROM ait_lotto_profiles WHERE user_id=?1",
        &[Value::Blob(user.to_vec())],
    )?;
    let row = rows
        .first()
        .ok_or_else(|| unauthorized("AUTH_REQUIRED", "연결을 다시 확인해 주세요."))?;
    hmac_hex(
        &settings::required("AIT_IDENTITY_HMAC_SECRET")?,
        &format!("{scope}:{}", db::text(&row[0], "identity")?),
    )
}
fn promotions_configured() -> bool {
    settings::string_or("AIT_PROMOTIONS_ENABLED", "false") == "true"
        && settings::string("MTLS_PROXY_URL").is_some()
}
pub(crate) fn active_campaign(
    tx: &mut Transaction,
    now: i64,
    kind: Kind,
) -> ApiResult<Option<Campaign>> {
    if !promotions_configured() {
        return Ok(None);
    }
    let rows = db::tx_query(
        tx,
        "SELECT id,provider_promotion_code,reward_amount,(budget_limit_amount >= reward_amount + coalesce((SELECT reserved_amount FROM ait_lotto_promotion_usage WHERE campaign_id=c.id),0) AND (max_grant_count IS NULL OR max_grant_count > coalesce((SELECT grant_count FROM ait_lotto_promotion_usage WHERE campaign_id=c.id),0))) FROM promotion_campaigns c WHERE feature_key=?2 AND status='ACTIVE' AND starts_at<=?1 AND ends_at>?1 ORDER BY starts_at DESC,id DESC LIMIT 1",
        &[Value::Integer(now), Value::Text(kind.source().into())],
    )?;
    rows.first()
        .map(|r| {
            let available = db::integer(&r[3], "available")? == 1;
            Ok(Campaign {
                id: db::text(&r[0], "id")?,
                code: db::text(&r[1], "code")?,
                amount: db::integer(&r[2], "amount")?,
                available,
                unavailable: (!available).then_some("budget_exhausted"),
            })
        })
        .transpose()
}
/// The campaign a stored eligibility snapshot refers to, with its current operating
/// state. The snapshot's provider code and amount are never replaced by a newer one.
fn snapshot_campaign(
    tx: &mut Transaction,
    eligibility: &PointEligibility,
    now: i64,
) -> ApiResult<Campaign> {
    let rows = db::tx_query(
        tx,
        "SELECT status,coalesce(starts_at<=?1,0),coalesce(ends_at<=?1,0),(budget_limit_amount >= ?3 + coalesce((SELECT reserved_amount FROM ait_lotto_promotion_usage WHERE campaign_id=c.id),0) AND (max_grant_count IS NULL OR max_grant_count > coalesce((SELECT grant_count FROM ait_lotto_promotion_usage WHERE campaign_id=c.id),0))) FROM promotion_campaigns c WHERE id=?2",
        &[
            Value::Integer(now),
            Value::Text(eligibility.campaign_id.clone()),
            Value::Integer(eligibility.reward_amount),
        ],
    )?;
    let unavailable = match rows.first() {
        _ if !promotions_configured() => Some("paused"),
        None => Some("ended"),
        Some(r) => campaign_unavailable(
            &db::text(&r[0], "status")?,
            db::integer(&r[1], "started")? == 1,
            db::integer(&r[2], "ended")? == 1,
            db::integer(&r[3], "budget")? == 1,
        ),
    };
    let available = unavailable.is_none();
    Ok(Campaign {
        id: eligibility.campaign_id.clone(),
        code: eligibility.provider_promotion_code.clone(),
        amount: eligibility.reward_amount,
        available,
        unavailable,
    })
}
/// A stored claim can only be paid from an active, started, funded campaign.
pub(crate) fn campaign_unavailable(
    status: &str,
    started: bool,
    ended: bool,
    budget: bool,
) -> Option<&'static str> {
    match status {
        "ENDED" => Some("ended"),
        _ if ended => Some("ended"),
        "EXHAUSTED" => Some("budget_exhausted"),
        "ACTIVE" if started && !budget => Some("budget_exhausted"),
        "ACTIVE" if started => None,
        _ => Some("paused"),
    }
}
/// The campaign a first claim pays from. Under a cohort policy only a snapshot taken
/// inside the subject's window can start a claim, and it keeps its own campaign.
fn claim_campaign(
    tx: &mut Transaction,
    user: &[u8],
    kind: Kind,
    period: i64,
    now: i64,
) -> ApiResult<(Campaign, Option<String>)> {
    let config = attendance_rewards::current();
    let Some(policy) = &config.cohort else {
        let campaign = active_campaign(tx, now, kind)?
            .filter(|c| c.available)
            .ok_or_else(|| {
                conflict("PROMOTION_UNAVAILABLE", "진행 중인 출석 프로모션이 없어요.")
            })?;
        return Ok((campaign, None));
    };
    attendance_rewards::sync_attendance(tx, user, &config, now)?;
    let Some(eligibility) = attendance_rewards::eligibility_for(
        tx,
        user,
        kind.reward_kind(),
        kind.start(period),
        period,
    )?
    else {
        let ended = attendance_rewards::subject(tx, user, &config, policy, now)?
            .is_some_and(|s| s.point_window(policy, now).status == PointWindowStatus::Ended);
        return Err(if ended {
            forbidden(
                "POINT_WINDOW_ENDED",
                "토스 포인트 출석 혜택 기간이 끝났어요. 광고 스킵권은 계속 받을 수 있어요.",
            )
        } else {
            conflict("PROMOTION_UNAVAILABLE", "진행 중인 출석 프로모션이 없어요.")
        });
    };
    if eligibility.claim_ledger_id.is_some() {
        return Err(conflict(
            "PROMOTION_ALREADY_CLAIMED",
            "이미 신청한 출석 혜택이에요.",
        ));
    }
    if !eligibility.first_claim_open_at(now) {
        return Err(forbidden(
            "POINT_ELIGIBILITY_CLAIM_EXPIRED",
            "혜택 신청 기간이 지났어요.",
        ));
    }
    let campaign = snapshot_campaign(tx, &eligibility, now)?;
    if let Some(reason) = campaign.unavailable {
        return Err(conflict(
            "PROMOTION_UNAVAILABLE",
            match reason {
                "budget_exhausted" => "프로모션 예산이 모두 소진되어 지급할 수 없어요.",
                "ended" => "프로모션이 종료되어 지급할 수 없어요.",
                _ => "프로모션 지급을 잠시 쉬고 있어요. 출석 혜택 내역에서 상태를 확인해 주세요.",
            },
        ));
    }
    Ok((campaign, Some(eligibility.id)))
}
fn period_for(tx: &mut Transaction, user: &[u8], kind: Kind, today: i64) -> ApiResult<Option<i64>> {
    match kind {
        Kind::Daily => Ok(attendance::checked(tx, user, today)?.then_some(today)),
        Kind::Weekly => attendance::weekly_period(tx, user, today),
    }
}
fn existing_claim(
    tx: &mut Transaction,
    user: &[u8],
    kind: Kind,
    period: i64,
) -> ApiResult<Option<Vec<Value>>> {
    Ok(db::tx_query(tx,"SELECT status,id,campaign_id,reward_amount,created_at,provider_transaction_key FROM promotion_reward_ledger WHERE user_id=?1 AND source_type=?2 AND source_id=?3 ORDER BY created_at DESC LIMIT 1",&[Value::Blob(user.to_vec()),Value::Text(kind.source().into()),Value::Text(period.to_string())])?.into_iter().next())
}
fn claim_view(r: &[Value], kind: &str, period: Option<i64>, now: i64) -> ApiResult<Json> {
    let status = db::text(&r[0], "status")?;
    // Three-step rows legitimately hold a key while pending; only a missing
    // campaign or an unsettled age signals operator attention.
    let needs_review = status == "pending"
        && (db::nullable_text(&r[2])?.is_none() || now - db::integer(&r[4], "created")? > 600_000);
    Ok(
        json!({"kind":kind,"periodDay":period,"campaignId":db::nullable_text(&r[2])?,"claimId":db::text(&r[1],"claim")?,"amount":db::integer(&r[3],"amount")?,"eligible":false,"available":false,"status":if needs_review{"needs_review"}else{&status}}),
    )
}
fn reserved_period(tx: &mut Transaction, user: &[u8], kind: Kind, end: i64) -> ApiResult<bool> {
    let subject = identity(tx, user, "attendance-reward")?;
    Ok(!db::tx_query(tx,"SELECT 1 FROM ait_lotto_promotion_reservations WHERE subject_hmac=?1 AND reward_kind=?2 AND period_start<=?3 AND period_end>=?4 LIMIT 1",&[Value::Text(subject),Value::Text(kind.as_str().into()),Value::Integer(end),Value::Integer(kind.start(end))])?.is_empty())
}
pub(crate) fn unseal(key: &str) -> ApiResult<String> {
    trailbase_toss_identity::unseal_toss_user_key(
        &settings::required("AIT_IDENTITY_ENCRYPTION_KEY")?,
        key,
    )
    .map_err(|_| internal("Cannot decrypt recipient"))
}
pub(crate) async fn proxy_post(path: &str, payload: Json) -> ApiResult<Json> {
    trailbase_guest_common::post_json_with_optional_bearer(
        &trailbase_guest_common::join_url(&settings::required("MTLS_PROXY_URL")?, path),
        payload,
        Some(&settings::required("MTLS_PROXY_TOKEN")?),
    )
    .await
    .map_err(|_| internal(format!("Toss proxy request failed at {path}")))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Claim {
    campaign_id: Option<String>,
    claim_id: Option<String>,
    kind: Option<Kind>,
    period_day: Option<i64>,
}
pub(crate) async fn claim_promotion(req: &mut Request) -> ApiResult<Json> {
    let input: Claim = body(req).await?;
    if input.campaign_id.as_ref().is_some_and(|v| v.len() > 128)
        || input.claim_id.as_ref().is_some_and(|v| v.len() > 128)
    {
        return Err(bad_request("INVALID_CLAIM", "지급 요청을 확인해 주세요."));
    }
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    if let Some(id) = input.claim_id {
        db::tx_commit(&mut tx)?;
        return reconcile_claim(&user.id, &id).await;
    }
    let kind = input
        .kind
        .ok_or_else(|| bad_request("INVALID_REWARD_KIND", "받을 출석 혜택을 선택해 주세요."))?;
    attendance::sync_cycles(&mut tx, &user.id, now)?;
    let period = input
        .period_day
        .or(period_for(&mut tx, &user.id, kind, kst_day(now))?)
        .ok_or_else(|| forbidden("NOT_ELIGIBLE", "출석 조건을 먼저 채워 주세요."))?;
    if let Some(r) = existing_claim(&mut tx, &user.id, kind, period)? {
        let id = db::text(&r[1], "claim")?;
        db::tx_commit(&mut tx)?;
        return reconcile_claim(&user.id, &id).await;
    }
    if period_for(&mut tx, &user.id, kind, kst_day(now))? != Some(period) {
        return Err(forbidden("NOT_ELIGIBLE", "출석 현황을 다시 확인해 주세요."));
    }
    let (campaign, _) = claim_campaign(&mut tx, &user.id, kind, period, now)?;
    if input.campaign_id.as_deref() != Some(&campaign.id) {
        return Err(conflict(
            "CAMPAIGN_CHANGED",
            "프로모션 정보가 바뀌었어요. 다시 확인해 주세요.",
        ));
    }
    if reserved_period(&mut tx, &user.id, kind, period)? {
        return Err(conflict(
            "PROMOTION_ALREADY_CLAIMED",
            "이미 신청한 출석 혜택이에요.",
        ));
    }
    let rows = db::tx_query(
        &mut tx,
        "SELECT anonymous_key_sealed FROM ait_lotto_profiles WHERE user_id=?1",
        &[Value::Blob(user.id.clone())],
    )?;
    let sealed = db::nullable_text(&rows[0][0])?
        .ok_or_else(|| conflict("RECIPIENT_UNAVAILABLE", "앱을 다시 열고 시도해 주세요."))?;
    let anon_key = unseal(&sealed)?;
    // Commit the snapshot and tickets reconciled above before the provider call.
    db::tx_commit(&mut tx)?;
    let verified = proxy_post(
        "/internal/apps-in-toss/anonymous-key/verify",
        json!({"anonKey":anon_key}),
    )
    .await?;
    if verified["valid"] != true || verified["mode"] != "forward" {
        return Err(forbidden(
            "INVALID_RECIPIENT",
            "토스 연결 정보를 확인해 주세요.",
        ));
    }
    let mut tx = db::tx()?;
    let current_user = auth::user(req, &mut tx)?;
    if current_user.id != user.id {
        return Err(unauthorized(
            "AUTH_REQUIRED",
            "앱 연결을 다시 확인해 주세요.",
        ));
    }
    let now = db::now_ms_tx(&mut tx)?;
    // The provider verification crosses an await: recheck identity, date, eligibility and capacity.
    if let Some(r) = existing_claim(&mut tx, &user.id, kind, period)? {
        let id = db::text(&r[1], "claim")?;
        db::tx_commit(&mut tx)?;
        return reconcile_claim(&user.id, &id).await;
    }
    if period_for(&mut tx, &user.id, kind, kst_day(now))? != Some(period) {
        return Err(conflict(
            "ATTENDANCE_CHANGED",
            "출석 현황이 바뀌었어요. 다시 확인해 주세요.",
        ));
    }
    let (current, eligibility) = claim_campaign(&mut tx, &user.id, kind, period, now)?;
    if current.id != campaign.id
        || current.amount != campaign.amount
        || current.code != campaign.code
    {
        return Err(conflict("CAMPAIGN_CHANGED", "프로모션 정보가 바뀌었어요."));
    }
    if reserved_period(&mut tx, &user.id, kind, period)? {
        return Err(conflict(
            "PROMOTION_ALREADY_CLAIMED",
            "이미 신청한 출석 혜택이에요.",
        ));
    }
    let subject = identity(&mut tx, &user.id, "attendance-reward")?;
    let token = identity(
        &mut tx,
        &user.id,
        &format!("promotion:{}:{}:{period}", current.id, kind.as_str()),
    )?;
    let request_id = format!("ait-attendance-{token}");
    db::tx_execute(
        &mut tx,
        "INSERT INTO ait_lotto_promotion_reservations(campaign_id,identity_hmac,reward_amount,created_at,subject_hmac,reward_kind,period_start,period_end) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        &[
            Value::Text(current.id.clone()),
            Value::Text(token),
            Value::Integer(current.amount),
            Value::Integer(now),
            Value::Text(subject),
            Value::Text(kind.as_str().into()),
            Value::Integer(kind.start(period)),
            Value::Integer(period),
        ],
    )?;
    let ledger = rewards::insert_promotion_reward_ledger_tx(
        &mut tx,
        rewards::DEFAULT_PROMOTION_REWARD_LEDGER_TABLE,
        rewards::PromotionRewardLedgerInsert {
            id: None,
            user: &user.id,
            campaign_id: Some(&current.id),
            source_type: kind.source(),
            source_id: Some(&period.to_string()),
            reward_amount: current.amount,
            provider: None,
            provider_request_id: &request_id,
            requested_at: now,
            now,
        },
    )?;
    if let (Some(id), true) = (&eligibility, ledger.inserted) {
        // Links the snapshot's first claim; an expired or reused snapshot rolls back.
        cohorts::mark_point_eligibility_claimed_tx(&mut tx, &user.id, id, &ledger.record.id, now)?;
    }
    db::tx_commit(&mut tx)?;
    if !ledger.inserted {
        return reconcile_claim(&user.id, &ledger.record.id).await;
    }
    execute_reward(
        &RewardAttempt::from(&ledger.record),
        &anon_key,
        &current.code,
    )
    .await?;
    claim_status(&user.id, &ledger.record.id)
}
pub(crate) fn store_outcome(id: &str, request_id: &str, response: &Json) -> ApiResult<()> {
    let mut outcome = rewards::promotion_reward_outcome_from_response(response, request_id);
    outcome.raw_response_json = None;
    let mut tx = db::tx()?;
    let now = db::now_ms_tx(&mut tx)?;
    let terminal = db::tx_query(
        &mut tx,
        "SELECT 1 FROM promotion_reward_ledger WHERE id=?1 AND status IN ('success','recorded')",
        &[Value::Text(id.into())],
    )?;
    if !terminal.is_empty() {
        // A slower concurrent status response cannot undo an acknowledged payment.
        db::tx_commit(&mut tx)?;
        return Ok(());
    }
    rewards::apply_promotion_reward_outcome_tx(
        &mut tx,
        rewards::DEFAULT_PROMOTION_REWARD_LEDGER_TABLE,
        id,
        &outcome,
        now,
    )?;
    db::tx_commit(&mut tx)?;
    Ok(())
}
/// Only execution facts are needed to resume an existing payment intent.
pub(crate) struct RewardAttempt {
    id: String,
    reward_amount: i64,
    provider_request_id: String,
    provider_transaction_key: Option<String>,
    protocol: Option<String>,
    execution_started_at: Option<i64>,
}
impl From<&rewards::PromotionRewardLedgerRecord> for RewardAttempt {
    fn from(r: &rewards::PromotionRewardLedgerRecord) -> Self {
        Self {
            id: r.id.clone(),
            reward_amount: r.reward_amount,
            provider_request_id: r.provider_request_id.clone(),
            provider_transaction_key: r.provider_transaction_key.clone(),
            protocol: r.protocol.clone(),
            execution_started_at: r.execution_started_at,
        }
    }
}
/// Drive one ledger row through the kit's persisted three-step reward
/// contract: prepare issues the provider transaction key, the key and the
/// execution claim are each committed before the external call, and a row
/// whose execution already started is only settled through the status
/// lookup. Unknown outcomes never allocate another payment.
pub(crate) async fn execute_reward(
    ledger: &RewardAttempt,
    anon_key: &str,
    promotion_code: &str,
) -> ApiResult<()> {
    let table = rewards::DEFAULT_PROMOTION_REWARD_LEDGER_TABLE;
    let url = settings::required("MTLS_PROXY_URL")?;
    let token = settings::required("MTLS_PROXY_TOKEN")?;
    let proxy_error =
        |step: &str| internal(format!("Toss proxy request failed at promotion {step}"));
    let mut transaction_key = ledger.provider_transaction_key.clone();
    if ledger.protocol.as_deref() == Some("three-step") && ledger.execution_started_at.is_none() {
        if transaction_key.is_none() {
            let prepared = proxy::promotion_reward_prepare(
                &url,
                Some(&token),
                rewards::promotion_reward_prepare_payload(
                    rewards::PromotionRecipient::AnonymousKey(anon_key),
                )?,
            )
            .await
            .map_err(|_| proxy_error("prepare"))?;
            let issued = prepared["providerTransactionKey"]
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| internal("Promotion prepare did not issue a transaction key"))?
                .to_string();
            let mut tx = db::tx()?;
            let now = db::now_ms_tx(&mut tx)?;
            // Prepare may race with a retry/job. Reuse the committed winner's
            // key, never replace it with a second prepare response.
            let rows = db::tx_query(
                &mut tx,
                "SELECT provider_transaction_key FROM promotion_reward_ledger WHERE id=?1",
                &[Value::Text(ledger.id.clone())],
            )?;
            transaction_key = rows
                .first()
                .map(|r| db::nullable_text(&r[0]))
                .transpose()?
                .flatten();
            if transaction_key.is_none() {
                transaction_key = rewards::store_promotion_transaction_key_tx(
                    &mut tx, table, &ledger.id, &issued, now,
                )?
                .provider_transaction_key;
            }
            db::tx_commit(&mut tx)?;
        }
        let mut tx = db::tx()?;
        let now = db::now_ms_tx(&mut tx)?;
        let claimed = rewards::begin_promotion_reward_execute_tx(&mut tx, table, &ledger.id, now)?;
        db::tx_commit(&mut tx)?;
        if let Some(record) = claimed {
            let payload =
                rewards::promotion_reward_payload_for_recipient(rewards::PromotionRewardRequest {
                    provider_request_id: &record.provider_request_id,
                    provider_transaction_key: record
                        .provider_transaction_key
                        .as_deref()
                        .ok_or_else(|| {
                            internal("Promotion execution requires a persisted transaction key")
                        })?,
                    promotion: &rewards::PromotionGrantContext {
                        campaign_id: record.campaign_id.clone(),
                        provider_promotion_code: Some(promotion_code.into()),
                        reward_amount: record.reward_amount,
                        source: record.source_type.clone(),
                    },
                    requested_at: record.requested_at,
                    recipient: rewards::PromotionRecipient::AnonymousKey(anon_key),
                    eligibility_id: None,
                    user_id: None,
                    source_type: Some(&record.source_type),
                    source_id: record.source_id.clone().map(Json::String),
                })?;
            let response = proxy::promotion_reward_execute(&url, Some(&token), payload)
                .await
                .map_err(|_| proxy_error("execute"))?;
            store_outcome(&ledger.id, &record.provider_request_id, &response)?;
            return Ok(());
        }
        // Another worker already claimed the execution; settle via status.
    }
    let key = transaction_key
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            conflict(
                "PROMOTION_UNSETTLED",
                "지급 결과를 확인하고 있어요. 잠시 후 다시 확인해 주세요.",
            )
        })?;
    let response = proxy::promotion_reward_status_with_payload(
        &url,
        Some(&token),
        json!({
            "anonKey": anon_key,
            "providerRequestId": ledger.provider_request_id,
            "providerTransactionKey": key,
            "promotionCode": promotion_code,
            "amount": ledger.reward_amount,
        }),
    )
    .await
    .map_err(|_| proxy_error("status"))?;
    store_outcome(&ledger.id, &ledger.provider_request_id, &response)
}
fn claim_status(user: &[u8], id: &str) -> ApiResult<Json> {
    let mut tx = db::tx()?;
    let now = db::now_ms_tx(&mut tx)?;
    let rows = db::tx_query(
        &mut tx,
        "SELECT status,reward_amount,provider_transaction_key,created_at,campaign_id FROM promotion_reward_ledger WHERE id=?1 AND user_id=?2 AND source_type IN ('ait_lotto_attendance','ait_lotto_attendance_daily','ait_lotto_attendance_weekly')",
        &[Value::Text(id.into()), Value::Blob(user.to_vec())],
    )?;
    let r = rows
        .first()
        .ok_or_else(|| not_found("CLAIM_NOT_FOUND", "지급 요청을 확인하지 못했어요."))?;
    let status = db::text(&r[0], "status")?;
    let needs_review = status == "pending"
        && (db::nullable_text(&r[4])?.is_none() || now - db::integer(&r[3], "created")? > 600_000);
    let value = json!({"status":if needs_review {"needs_review"}else{&status},"amount":db::integer(&r[1],"amount")?});
    db::tx_commit(&mut tx)?;
    Ok(value)
}
pub(crate) async fn reconcile_claim(user: &[u8], id: &str) -> ApiResult<Json> {
    if settings::string_or("AIT_PROMOTIONS_ENABLED", "false") != "true" {
        return claim_status(user, id);
    }
    let mut tx = db::tx()?;
    let now = db::now_ms_tx(&mut tx)?;
    let rows = db::tx_query(
        &mut tx,
        "SELECT l.id,l.reward_amount,l.provider_request_id,l.provider_transaction_key,l.protocol,l.execution_started_at,c.provider_promotion_code,p.anonymous_key_sealed,(c.status='ACTIVE' AND c.starts_at<=?3 AND c.ends_at>?3) FROM promotion_reward_ledger l JOIN promotion_campaigns c ON c.id=l.campaign_id JOIN ait_lotto_profiles p ON p.user_id=l.user_id WHERE l.id=?1 AND l.user_id=?2 AND l.source_type IN ('ait_lotto_attendance','ait_lotto_attendance_daily','ait_lotto_attendance_weekly') AND l.status IN ('pending','failed') AND p.disabled=0",
        &[
            Value::Text(id.into()),
            Value::Blob(user.to_vec()),
            Value::Integer(now),
        ],
    )?;
    // A provider outage must not let the oldest five rows starve later
    // recovery work. This timestamp is not an execution or success marker.
    if !rows.is_empty() {
        db::tx_execute(
            &mut tx,
            "UPDATE promotion_reward_ledger SET updated_at=?2 WHERE id=?1",
            &[Value::Text(id.into()), Value::Integer(now)],
        )?;
    }
    db::tx_commit(&mut tx)?;
    if let Some(r) = rows.first() {
        let attempt = RewardAttempt {
            id: db::text(&r[0], "id")?,
            reward_amount: db::integer(&r[1], "amount")?,
            provider_request_id: db::text(&r[2], "request")?,
            provider_transaction_key: db::nullable_text(&r[3])?,
            protocol: db::nullable_text(&r[4])?,
            execution_started_at: match &r[5] {
                Value::Null => None,
                v => Some(db::integer(v, "execution")?),
            },
        };
        let resumable = attempt.protocol.as_deref() == Some("three-step")
            && attempt.execution_started_at.is_none();
        // Paused/expired campaigns cannot start a payment, but an execution
        // already dispatched must remain reconcilable. Legacy keyless rows
        // have unknown execution history and must never issue another key.
        if (resumable && db::integer(&r[8], "active")? == 1)
            || (!resumable && attempt.provider_transaction_key.is_some())
        {
            execute_reward(
                &attempt,
                &unseal(&db::text(&r[7], "recipient")?)?,
                &db::text(&r[6], "code")?,
            )
            .await?;
        }
    }
    claim_status(user, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn kst_boundary() {
        assert_eq!(kst_day(53_999_999), 0);
        assert_eq!(kst_day(54_000_000), 1);
    }
    #[test]
    fn stored_claims_report_why_a_campaign_cannot_pay() {
        assert_eq!(campaign_unavailable("ACTIVE", true, false, true), None);
        assert_eq!(
            campaign_unavailable("ACTIVE", true, false, false),
            Some("budget_exhausted")
        );
        assert_eq!(
            campaign_unavailable("EXHAUSTED", true, false, true),
            Some("budget_exhausted")
        );
        assert_eq!(
            campaign_unavailable("ACTIVE", true, true, true),
            Some("ended")
        );
        assert_eq!(
            campaign_unavailable("ENDED", true, false, true),
            Some("ended")
        );
        assert_eq!(
            campaign_unavailable("PAUSED", true, false, true),
            Some("paused")
        );
        assert_eq!(
            campaign_unavailable("ACTIVE", false, false, true),
            Some("paused")
        );
    }
}
