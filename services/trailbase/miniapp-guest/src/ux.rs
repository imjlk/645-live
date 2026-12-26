//! Public, read-only release switches and bounded private experiment measurements.
use crate::{auth, body, db, metrics};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use trailbase_guest_common::responses::*;
use trailbase_wasm::{
    db::{Transaction, Value},
    http::Request,
};

const WEEK: i64 = 604_800_000;
const TESTS: [&str; 11] = [
    "first_save",
    "compact_home",
    "inline_notification",
    "unread_first",
    "summary_first",
    "next_round",
    "attendance_progress",
    "short_report",
    "result_share",
    "return_ad",
    "web_entry",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Week {
    revision: i64,
    starts_at: Option<i64>,
    mode: String,
    active: Vec<String>,
    shipped: Vec<String>,
}

pub(crate) fn week(tx: &mut Transaction) -> ApiResult<Week> {
    let rows = db::tx_query(
        tx,
        "SELECT revision,starts_at,mode,active,shipped FROM ait_lotto_ux_week WHERE id=1",
        &[],
    )?;
    let row = rows
        .first()
        .ok_or_else(|| internal("Missing UX configuration"))?;
    let plan = Week {
        revision: db::integer(&row[0], "revision")?,
        starts_at: if matches!(row[1], Value::Null) {
            None
        } else {
            Some(db::integer(&row[1], "start")?)
        },
        mode: db::text(&row[2], "mode")?,
        active: serde_json::from_str(&db::text(&row[3], "active")?).map_err(internal)?,
        shipped: serde_json::from_str(&db::text(&row[4], "shipped")?).map_err(internal)?,
    };
    let mut keys = std::collections::HashSet::new();
    for key in plan.active.iter().chain(&plan.shipped) {
        if !TESTS.contains(&key.as_str()) || !keys.insert(key) {
            return Err(internal("Invalid UX configuration"));
        }
    }
    Ok(plan)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    revision: i64,
    version: String,
    events: Vec<Metric>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Metric {
    test: String,
    source: String,
    cadence: String,
    at: i64,
    elapsed: i64,
    round: Option<i64>,
    id: String,
}

fn label(value: &str, limit: usize) -> bool {
    !value.is_empty()
        && value.len() <= limit
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}

fn valid(event: &Metric, plan: &Week, now: i64) -> bool {
    let Some(start) = plan.starts_at else {
        return false;
    };
    if !label(&event.id, 64)
        || !matches!(
            event.cadence.as_str(),
            "control" | "short" | "none" | "unknown"
        )
        || !(start..start + WEEK).contains(&event.at)
        || !(now - 300_000..=now + 30_000).contains(&event.at)
        || !(0..=event.at - start).contains(&event.elapsed)
    {
        return false;
    }
    let source = event.source.as_str();
    if event.test == "activity" {
        return event.elapsed == 0
            && event.round.is_none()
            && matches!(
                source,
                "generated"
                    | "ad_continued"
                    | "ticket_used"
                    | "ad_impression"
                    | "banner_impression"
                    | "ad_failed"
                    | "generation_error"
            );
    }
    if event.test == "web_entry" || !plan.active.contains(&event.test) {
        return false;
    }
    // Only a first exposure needs the draw reference for publication-time attribution.
    if matches!(source, "eligible" | "already_saved") {
        let Some(round) = event.round else {
            return false;
        };
        return event.elapsed == 0
            && (1..=crate::lotto::target_round(now)).contains(&round)
            && (source == "eligible" || event.test == "compact_home");
    }
    event.round.is_none()
        && matches!(
            source,
            "generated"
                | "generated_d1"
                | "first_saved"
                | "next_saved"
                | "removed"
                | "watch_registered"
                | "notification_declined"
                | "notification_disabled"
                | "notification_error"
                | "result_opened"
                | "result_viewed"
                | "result_revisited"
                | "next_opened"
                | "checked_in"
                | "report_used"
                | "custom_opened"
                | "insights_opened"
                | "share_requested"
                | "share_failed"
        )
}

pub(crate) async fn ingest(req: &mut Request) -> ApiResult<Json> {
    let batch: Batch = body(req).await?;
    if batch.events.is_empty() || batch.events.len() > 20 || !label(&batch.version, 24) {
        return Err(bad_request("INVALID_BATCH", "지표 묶음을 확인해 주세요."));
    }
    let mut tx = db::tx()?;
    let user = auth::user(req, &mut tx)?;
    let plan = week(&mut tx)?;
    let principal = URL_SAFE_NO_PAD.encode(&user.id);
    if batch.revision != plan.revision || plan.starts_at.is_none() || plan.active.is_empty() {
        return Ok(json!({"accepted":0}));
    }
    let now = metrics::begin_ingest(&mut tx, &user.id, batch.events.len())?;
    for event in batch.events {
        // Ignore a stale event without discarding valid records from the same batch.
        if !valid(&event, &plan, now) {
            continue;
        }
        let experiment = format!("{}_{}_v{}", event.test, plan.mode, plan.revision);
        let (name, arm) = if event.test == "activity" {
            ("ux_activity", "all")
        } else {
            let exposed = matches!(event.source.as_str(), "eligible" | "already_saved");
            let arm = if metrics::bucket(&experiment, &principal) == 0 {
                "control"
            } else {
                "treatment"
            };
            let name = if exposed { "ux_exposed" } else { "ux_outcome" };
            (name, arm)
        };
        let props = json!({
            "app_version": batch.version,
            "ux_experiment": experiment,
            "ux_arm": arm,
            "ux_cadence": event.cadence,
            "elapsed_ms": event.elapsed,
            "source": event.source,
            "ux_revision": plan.revision,
            "ux_start": plan.starts_at,
            "draw_round": event.round
        });
        db::tx_execute(
            &mut tx,
            "INSERT OR IGNORE INTO analytics.events(name,source,props_json,user_id,client_at,server_at,request_id)
             VALUES (?1,?2,?3,?4,?5,?6,?7)",
            &[
                Value::Text(name.into()),
                Value::Text(arm.into()),
                Value::Text(props.to_string()),
                Value::Blob(user.id.clone()),
                Value::Integer(event.at),
                Value::Integer(now),
                Value::Text(format!("ux.{}.{}", plan.revision, event.id)),
            ],
        )?;
    }
    metrics::finish_ingest(tx, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowlist_and_window() {
        let t = 1_800_000_000_000;
        let plan = Week {
            revision: 1,
            starts_at: Some(t),
            mode: "split".into(),
            active: vec!["compact_home".into()],
            shipped: vec![],
        };
        let mut event = Metric {
            test: "compact_home".into(),
            source: "eligible".into(),
            cadence: "short".into(),
            at: t,
            elapsed: 0,
            id: "r-1".into(),
            round: Some(1000),
        };
        assert!(valid(&event, &plan, t));
        event.test = "unknown".into();
        assert!(!valid(&event, &plan, t));
        event.test = "activity".into();
        event.source = "raw".into();
        assert!(!valid(&event, &plan, t));
        event.source = "ad_impression".into();
        assert!(!valid(&event, &plan, t));
        event.round = None;
        event.at = t + WEEK - 1;
        assert!(valid(&event, &plan, t + WEEK));
        event.at += 1;
        assert!(!valid(&event, &plan, t + WEEK));
        let extra = r#"{"test":"activity","source":"generated","at":0,"elapsed":0,"id":"one","cadence":"short","numbers":[1]}"#;
        assert!(serde_json::from_str::<Metric>(extra).is_err());
    }
}
