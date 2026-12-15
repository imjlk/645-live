use crate::{attendance, auth, body, db, generation_ads, lotto, settings};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use trailbase_guest_common::{
    ad_skip_tickets::{
        self as tickets, AdOpportunityClaim, AdOpportunityResolution, AdSkipEligibility,
    },
    responses::*,
};
use trailbase_wasm::{
    db::{Transaction, Value},
    http::Request,
};

pub(crate) fn grant_pass(
    tx: &mut Transaction,
    user: &[u8],
    feature: &str,
    expires: i64,
) -> ApiResult<()> {
    db::tx_execute(
        tx,
        "INSERT INTO ait_lotto_entitlements(user_id, feature, expires_at) VALUES (?1,?2,?3) ON CONFLICT(user_id, feature) DO UPDATE SET expires_at = max(ait_lotto_entitlements.expires_at, excluded.expires_at)",
        &[
            Value::Blob(user.to_vec()),
            Value::Text(feature.into()),
            Value::Integer(expires),
        ],
    )?;
    Ok(())
}
pub(crate) async fn config(req: &mut Request) -> ApiResult<Json> {
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    let generation_ad_required = generation_ads::required(&mut tx, &user.id, now)?;
    let generation_ad_policy = generation_ads::device_policy(&mut tx)?;
    // A display hint only. The start and ticket transactions remain authoritative.
    let pending = db::tx_query(
        &mut tx,
        "SELECT coalesce(max(expires_at),?2)-?2 FROM ait_lotto_ad_sessions
         WHERE user_id=?1 AND status='pending' AND placement='generation_continue' AND expires_at>?2",
        &[Value::Blob(user.id.clone()), Value::Integer(now)],
    )?;
    let pending_ms = db::integer(&pending[0][0], "pending_ms")?;
    let rows = db::tx_query(
        &mut tx,
        "SELECT placement, enabled, rewarded_group_id, interstitial_group_id, rewarded_weight, pass_duration_ms FROM ait_lotto_ad_placements",
        &[],
    )?;
    let test = settings::string_or("AIT_TEST_ADS", "false") == "true";
    let placements = rows.iter().map(|r| -> ApiResult<Json> {
        let feature = db::text(&r[0], "placement")?;
        let (rewarded, interstitial) = groups(r, test)?;
        let restore = feature == "attendance_restore";
        let interstitial = if restore { None } else { interstitial };
        let enabled = (test || db::integer(&r[1], "enabled")? == 1)
            && (rewarded.is_some() || interstitial.is_some());
        Ok(json!({"placement":feature,"enabled":enabled,"rewardedGroupId":rewarded,"interstitialGroupId":interstitial,"rewardedWeight":if restore {100} else {db::integer(&r[4],"weight")?},"passDurationMs":if feature=="custom" || feature=="report" {0} else {db::integer(&r[5],"duration")?}}))
    }).collect::<ApiResult<Vec<_>>>()?;
    // Compatibility hints for older clients; feature requests no longer check
    // expiring entitlements, and continuation ads do not create entitlements.
    let passes = json!({"custom":now+86400000,"report":now+86400000});
    db::tx_commit(&mut tx)?;
    let inline_banner = if test {
        Some("ait-ad-test-banner-id".into())
    } else {
        settings::string("AIT_BANNER_INLINE_GROUP_ID")
            .or_else(|| settings::string("AIT_BANNER_GROUP_ID"))
    };
    let card_banner = if test {
        Some("ait-ad-test-native-image-id".into())
    } else {
        settings::string("AIT_BANNER_CARD_GROUP_ID")
    };
    let mut feed_inline_groups = Vec::<String>::new();
    if !test {
        for id in settings::string_or("AIT_FEED_INLINE_GROUP_IDS", "")
            .split(',')
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .take(20)
        {
            if !feed_inline_groups.iter().any(|value| value == id) {
                feed_inline_groups.push(id.into());
            }
        }
    }
    if feed_inline_groups.is_empty() {
        feed_inline_groups.extend(inline_banner.clone());
    }
    Ok(
        json!({"pendingGenerationAdMs":pending_ms,"followUpMetrics":true,"purchaseLinkMetrics":true,"adFreeSku":settings::string("AIT_AD_FREE_SKU"),"featureAccess":"basic","featureAdPolicy":{"minUses":3,"maxUses":15},"placements":placements,"passes":passes,"testMode":test,"bannerGroupId":inline_banner,"bannerGroups":{"inline":inline_banner,"card":card_banner},"feedInlineGroupIds":feed_inline_groups,"generationAdRequired":generation_ad_required,"generationAdPolicy":generation_ad_policy,"serverTime":now}),
    )
}
/// The global usage cap and cooldown span placements to limit full-screen ad pressure.
pub(crate) fn pressure_limited(
    tx: &mut Transaction,
    user: &[u8],
    now: i64,
    cooldown: i64,
    cap: i64,
) -> ApiResult<bool> {
    let usage = db::tx_query(
        tx,
        "SELECT count(*), coalesce(max(created_at),0) FROM ait_lotto_ad_sessions WHERE user_id = ?1 AND created_at >= ?2",
        &[
            Value::Blob(user.to_vec()),
            Value::Integer(crate::engagement::kst_day(now) * 86_400_000 - 32_400_000),
        ],
    )?;
    Ok(db::integer(&usage[0][0], "count")? >= cap
        || now - db::integer(&usage[0][1], "last")? < cooldown)
}
/// Read-only ticket check for custom/report prompts, whose cadence is device-owned.
/// A disabled placement or a pressure limit means the ad path would continue for
/// free, so a ticket is not charged either.
pub(crate) fn feature_ticket_eligibility(
    tx: &mut Transaction,
    user: &[u8],
    placement: &str,
    now: i64,
) -> ApiResult<AdSkipEligibility> {
    let rows = db::tx_query(
        tx,
        "SELECT placement, enabled, rewarded_group_id, interstitial_group_id, cooldown_ms, daily_cap FROM ait_lotto_ad_placements WHERE placement = ?1",
        &[Value::Text(placement.into())],
    )?;
    let Some(row) = rows.first() else {
        return Ok(AdSkipEligibility::Free);
    };
    let test = settings::string_or("AIT_TEST_ADS", "false") == "true";
    let (rewarded, interstitial) = groups(row, test)?;
    if (!test && db::integer(&row[1], "enabled")? != 1)
        || (rewarded.is_none() && interstitial.is_none())
        || pressure_limited(
            tx,
            user,
            now,
            db::integer(&row[4], "cooldown")?,
            db::integer(&row[5], "cap")?,
        )?
    {
        return Ok(AdSkipEligibility::Free);
    }
    Ok(AdSkipEligibility::Due)
}
/// An unexpired ad for the same prompt must settle before a ticket can decide it.
pub(crate) fn ad_in_progress(
    tx: &mut Transaction,
    user: &[u8],
    placement: &str,
    opportunity_key: &str,
    now: i64,
) -> ApiResult<bool> {
    Ok(!db::tx_query(
        tx,
        "SELECT 1 FROM ait_lotto_ad_sessions WHERE user_id=?1 AND status='pending' AND expires_at>?4 AND placement=?2 AND (ad_skip_opportunity_key IS NULL OR ad_skip_opportunity_key=?3)",
        &[
            Value::Blob(user.to_vec()),
            Value::Text(placement.into()),
            Value::Text(opportunity_key.into()),
            Value::Integer(now),
        ],
    )?
    .is_empty())
}
fn groups(row: &[Value], test: bool) -> ApiResult<(Option<String>, Option<String>)> {
    if test {
        return Ok((
            Some("ait-ad-test-rewarded-id".into()),
            Some("ait-ad-test-interstitial-id".into()),
        ));
    }
    Ok((
        db::nullable_text(&row[2])?.filter(|v| !v.trim().is_empty()),
        db::nullable_text(&row[3])?.filter(|v| !v.trim().is_empty()),
    ))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Start {
    placement: String,
    #[serde(default)]
    experiment: Option<String>,
    #[serde(default)]
    client_managed_counter: bool,
    /// The client prompt this ad answers; a ticket may resolve the same prompt.
    #[serde(default)]
    opportunity_key: Option<String>,
}
pub(crate) async fn start(req: &mut Request) -> ApiResult<Json> {
    let input: Start = body(req).await?;
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    if input.experiment.as_deref().is_some_and(|experiment| {
        experiment != attendance::CURRENT_EXPERIMENT
            || input.placement != generation_ads::PLACEMENT
            || !input.client_managed_counter
    }) {
        return Err(bad_request(
            "INVALID_EXPERIMENT",
            "광고 정보를 다시 확인해 주세요.",
        ));
    }
    let rows = db::tx_query(
        &mut tx,
        "SELECT placement, enabled, rewarded_group_id, interstitial_group_id, rewarded_weight, pass_duration_ms, cooldown_ms, daily_cap FROM ait_lotto_ad_placements WHERE placement = ?1",
        &[Value::Text(input.placement.clone())],
    )?;
    let row = rows
        .first()
        .ok_or_else(|| bad_request("INVALID_PLACEMENT", "광고 종류를 확인해 주세요."))?;
    let test = settings::string_or("AIT_TEST_ADS", "false") == "true";
    let (rewarded, interstitial) = if input.experiment.is_some() && !test {
        experiment_groups(&mut tx, &user.id)?
    } else {
        groups(row, test)?
    };
    let restore = input.placement == "attendance_restore";
    // Restores never take a ticket, so they never carry an opportunity.
    let opportunity = input
        .opportunity_key
        .filter(|_| continuation(&input.placement));
    if let Some(key) = &opportunity {
        if !crate::ad_skips::valid_key(key) {
            return Err(bad_request(
                "INVALID_OPPORTUNITY",
                "광고 요청을 확인해 주세요.",
            ));
        }
        if tickets::find_ad_opportunity_tx(&mut tx, &user.id, &input.placement, key)?.is_some() {
            // A ticket or an earlier ad already settled this prompt: never show another.
            db::tx_commit(&mut tx)?;
            return Ok(json!({"alreadyGranted":true}));
        }
    }
    let available = if restore {
        rewarded.is_some()
    } else {
        rewarded.is_some() || interstitial.is_some()
    };
    if (!test && db::integer(&row[1], "enabled")? != 1) || !available {
        return Err(conflict("AD_UNAVAILABLE", "지금은 광고를 준비 중이에요."));
    }
    let generation_cycle = if input.placement == generation_ads::PLACEMENT {
        if input.client_managed_counter {
            generation_ads::prepare(&mut tx, &user.id, now)?;
        }
        let cycle = generation_ads::due_cycle(&mut tx, &user.id)?;
        if !generation_ads::required(&mut tx, &user.id, now)? {
            db::tx_commit(&mut tx)?;
            return Ok(json!({"alreadyGranted":true}));
        }
        cycle
    } else {
        None
    };
    if input.placement == "attendance_restore" {
        let restored = db::tx_query(
            &mut tx,
            "SELECT 1 FROM ait_lotto_attendance_restores WHERE user_id=?1 AND day=?2",
            &[
                Value::Blob(user.id.clone()),
                Value::Integer(crate::engagement::kst_day(now) - 1),
            ],
        )?;
        if !restored.is_empty() {
            db::tx_commit(&mut tx)?;
            return Ok(json!({"alreadyGranted":true}));
        }
        attendance::require_restore(&mut tx, &user.id, now)?;
    }
    // Keep expired attempts for usage accounting, but release their pending slot.
    db::tx_execute(
        &mut tx,
        "UPDATE ait_lotto_ad_sessions SET status='expired' WHERE user_id=?1 AND status='pending' AND expires_at<=?2",
        &[Value::Blob(user.id.clone()), Value::Integer(now)],
    )?;
    let pending = db::tx_query(
        &mut tx,
        "SELECT id FROM ait_lotto_ad_sessions WHERE user_id = ?1 AND status = 'pending'",
        &[Value::Blob(user.id.clone())],
    )?;
    if !pending.is_empty() {
        return Err(conflict(
            "AD_IN_PROGRESS",
            "진행 중인 광고를 닫은 뒤 잠시 기다려 주세요.",
        ));
    }
    let day = crate::engagement::kst_day(now);
    if pressure_limited(
        &mut tx,
        &user.id,
        now,
        db::integer(&row[6], "cooldown")?,
        db::integer(&row[7], "cap")?,
    )? {
        return Err(too_many_requests(
            "AD_COOLDOWN",
            "광고는 잠시 후 다시 볼 수 있어요.",
        ));
    }
    let rewarded_selected = restore
        || (rewarded.is_some()
            && (interstitial.is_none()
                || lotto::random_index(100) < db::integer(&row[4], "weight")? as usize));
    let (format, group) = if rewarded_selected {
        ("rewarded", rewarded.unwrap())
    } else {
        ("interstitial", interstitial.unwrap())
    };
    let id = lotto::random_id();
    let expires = now + 300_000;
    db::tx_execute(
        &mut tx,
        "INSERT INTO ait_lotto_ad_sessions(id,user_id,placement,format,group_id,created_at,expires_at,pass_duration_ms,attendance_day,generation_ad_cycle,ad_skip_opportunity_key) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
        &[
            Value::Text(id.clone()),
            Value::Blob(user.id),
            Value::Text(input.placement.clone()),
            Value::Text(format.into()),
            Value::Text(group.clone()),
            Value::Integer(now),
            Value::Integer(expires),
            Value::Integer(
                if input.placement == "custom" || input.placement == "report" {
                    0
                } else {
                    db::integer(&row[5], "duration")?
                },
            ),
            if input.placement == "attendance_restore" {
                Value::Integer(day)
            } else {
                Value::Null
            },
            generation_cycle.map(Value::Integer).unwrap_or(Value::Null),
            opportunity.map(Value::Text).unwrap_or(Value::Null),
        ],
    )?;
    db::tx_commit(&mut tx)?;
    Ok(json!({"alreadyGranted":false,"id":id,"format":format,"groupId":group,"expiresAt":expires}))
}
fn experiment_groups(
    tx: &mut Transaction,
    user: &[u8],
) -> ApiResult<(Option<String>, Option<String>)> {
    let arm = crate::metrics::variant(&URL_SAFE_NO_PAD.encode(user));
    let rows = db::tx_query(
        tx,
        "SELECT format,group_id FROM ait_lotto_generation_ad_groups WHERE experiment=?1 AND variant=?2",
        &[
            Value::Text(attendance::CURRENT_EXPERIMENT.into()),
            Value::Text(arm.into()),
        ],
    )?;
    let mut rewarded = None;
    let mut interstitial = None;
    for row in rows {
        let group = Some(db::text(&row[1], "group")?);
        match db::text(&row[0], "format")?.as_str() {
            "rewarded" => rewarded = group,
            "interstitial" => interstitial = group,
            _ => return Err(internal("invalid experiment format")),
        }
    }
    // Never contaminate a cohort report by silently falling back to shared groups.
    if rewarded.is_none() || interstitial.is_none() {
        return Err(conflict("AD_UNAVAILABLE", "지금은 광고를 준비 중이에요."));
    }
    Ok((rewarded, interstitial))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Complete {
    id: String,
    events: Vec<String>,
}
// SDK event strings are client observations, not signed SSV evidence. This path
// grants only bounded, non-cash app features; monetary promotion eligibility uses
// verified identity + server attendance and a separate ledger. The current Toss
// showFullScreenAd API exposes no SSV/custom-data field.
pub(crate) fn completed(format: &str, events: &[String]) -> bool {
    let has = |event: &str| events.iter().any(|v| v == event);
    has("show")
        && if format == "rewarded" {
            has("userEarnedReward")
        } else {
            has("impression") && has("dismissed")
        }
}
fn continuation(placement: &str) -> bool {
    matches!(placement, "generation_continue" | "custom" | "report")
}
fn completed_for_placement(placement: &str, format: &str, events: &[String]) -> bool {
    (placement != "attendance_restore" || format == "rewarded") && completed(format, events)
}
pub(crate) async fn complete(req: &mut Request) -> ApiResult<Json> {
    let input: Complete = body(req).await?;
    if input.events.len() > 30
        || input.events.iter().any(|e| {
            ![
                "requested",
                "show",
                "impression",
                "clicked",
                "dismissed",
                "userEarnedReward",
                "failedToShow",
                "cancelled",
            ]
            .contains(&e.as_str())
        })
    {
        return Err(bad_request(
            "INVALID_EVENTS",
            "광고 결과를 확인하지 못했어요.",
        ));
    }
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let now = db::now_ms_tx(&mut tx)?;
    let rows = db::tx_query(
        &mut tx,
        "SELECT placement,format,created_at,completed_at,expires_at,pass_duration_ms,status,attendance_day,generation_ad_cycle,ad_skip_opportunity_key FROM ait_lotto_ad_sessions WHERE id = ?1 AND user_id = ?2",
        &[Value::Text(input.id.clone()), Value::Blob(user.id.clone())],
    )?;
    let r = rows
        .first()
        .ok_or_else(|| not_found("AD_NOT_FOUND", "광고 요청이 만료됐어요."))?;
    let feature = db::text(&r[0], "placement")?;
    let status = db::text(&r[6], "status")?;
    if let Some(at) = db::nullable_integer(&r[3])? {
        db::tx_commit(&mut tx)?;
        return Ok(
            json!({"feature":feature,"expiresAt":at+db::integer(&r[5],"duration")?,"replayed":true,"continuedWithoutAd":continuation(&feature) && status == "cancelled"}),
        );
    }
    if status == "cancelled" || status == "expired" {
        return Err(conflict("AD_INCOMPLETE", "이미 종료된 광고 요청이에요."));
    }
    if now >= db::integer(&r[4], "expires")? {
        return Err(conflict("AD_EXPIRED", "광고 요청이 만료됐어요."));
    }
    let opportunity = db::nullable_text(&r[9])?;
    if continuation(&feature) && input.events == ["failedToShow"] {
        // A no-fill/unsupported SDK allows basic features and stays a cancelled
        // ad, never a fabricated impression, reward, or feature pass.
        let first = settle_opportunity(
            &mut tx,
            &user.id,
            &feature,
            opportunity.as_deref(),
            AdOpportunityResolution::Free,
            &input.id,
            now,
        )?;
        if first && feature == generation_ads::PLACEMENT {
            generation_ads::continued(&mut tx, &user.id, db::nullable_integer(&r[8])?, now)?;
        }
        db::tx_execute(
            &mut tx,
            "UPDATE ait_lotto_ad_sessions SET status='cancelled',completed_at=?1,events_json=?2 WHERE id=?3",
            &[
                Value::Integer(now),
                Value::Text(serde_json::to_string(&input.events).map_err(internal)?),
                Value::Text(input.id),
            ],
        )?;
        db::tx_commit(&mut tx)?;
        return Ok(json!({"feature":feature,"continuedWithoutAd":true,"replayed":false}));
    }
    if !completed_for_placement(&feature, &db::text(&r[1], "format")?, &input.events) {
        // Cancellation releases the outstanding slot without producing a pass.
        db::tx_execute(
            &mut tx,
            "UPDATE ait_lotto_ad_sessions SET status = 'cancelled' WHERE id = ?1",
            &[Value::Text(input.id)],
        )?;
        db::tx_commit(&mut tx)?;
        return Err(conflict(
            "AD_INCOMPLETE",
            if feature == "attendance_restore" {
                "보상형 광고를 완료해야 연속 출석을 복구할 수 있어요."
            } else {
                "광고를 완료하면 계속 이용할 수 있어요."
            },
        ));
    }
    let expires = now + db::integer(&r[5], "duration")?;
    // A ticket that already settled this prompt keeps its effect; the late ad is
    // recorded as watched but never opens another generation interval.
    let first = !continuation(&feature)
        || settle_opportunity(
            &mut tx,
            &user.id,
            &feature,
            opportunity.as_deref(),
            AdOpportunityResolution::Ad,
            &input.id,
            now,
        )?;
    if feature == generation_ads::PLACEMENT {
        if first {
            generation_ads::continued(&mut tx, &user.id, db::nullable_integer(&r[8])?, now)?;
        }
    } else if feature == "attendance_restore" {
        attendance::restore(
            &mut tx,
            &user.id,
            now,
            &input.id,
            db::nullable_integer(&r[7])?,
        )?;
        // A restore can complete a streak; a restored day itself earns no ticket.
        let config = crate::attendance_rewards::current();
        crate::attendance_rewards::sync_attendance(&mut tx, &user.id, &config, now)?;
    }
    db::tx_execute(
        &mut tx,
        "UPDATE ait_lotto_ad_sessions SET status = 'granted', completed_at = ?1, events_json = ?2 WHERE id = ?3",
        &[
            Value::Integer(now),
            Value::Text(serde_json::to_string(&input.events).map_err(internal)?),
            Value::Text(input.id),
        ],
    )?;
    db::tx_commit(&mut tx)?;
    Ok(json!({"feature":feature,"expiresAt":expires,"replayed":false,"opportunityResolved":!first}))
}
/// Records how a keyed prompt was settled. Returns false when a ticket (or another
/// ad) resolved it first, so this path must skip its effect.
fn settle_opportunity(
    tx: &mut Transaction,
    user: &[u8],
    placement: &str,
    key: Option<&str>,
    resolution: AdOpportunityResolution,
    session: &str,
    now: i64,
) -> ApiResult<bool> {
    let Some(key) = key else {
        return Ok(true);
    };
    Ok(matches!(
        tickets::claim_ad_opportunity_tx(tx, user, placement, key, resolution, session, now)?,
        AdOpportunityClaim::Claimed(_)
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    fn events(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }
    #[test]
    fn no_reward_on_dismiss_or_timeout() {
        assert!(!completed(
            "rewarded",
            &events(&["show", "impression", "dismissed"])
        ));
        assert!(completed(
            "rewarded",
            &events(&["show", "userEarnedReward"])
        ));
        assert!(!completed("interstitial", &events(&["show", "dismissed"])));
        assert!(completed(
            "interstitial",
            &events(&["show", "impression", "dismissed"])
        ));
        assert!(!completed_for_placement(
            "attendance_restore",
            "interstitial",
            &events(&["show", "impression", "dismissed", "userEarnedReward"])
        ));
        assert!(completed_for_placement(
            "attendance_restore",
            "rewarded",
            &events(&["show", "userEarnedReward"])
        ));
    }
}
