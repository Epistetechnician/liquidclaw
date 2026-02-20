//! System commands and job handlers for the agent.
//!
//! Extracted from `agent_loop.rs` to isolate the /help, /model, /status,
//! and other command processing from the core agent loop.

use std::cmp::max;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use rust_decimal::Decimal;
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::agent::session::Session;
use crate::agent::submission::SubmissionResult;
use crate::agent::{
    Agent, CopyTradingInitializationProfile, InformationSharingScope, MessageIntent,
    compile_copytrade_policy,
};
use crate::channels::{IncomingMessage, StatusUpdate};
use crate::error::{ConfigError, Error};
use crate::llm::ChatMessage;
use crate::settings::Settings;

const COMMAND_SUGGESTIONS: &[&str] = &[
    "help",
    "model",
    "version",
    "tools",
    "ping",
    "debug",
    "positions",
    "exposure",
    "funding",
    "vault",
    "risk",
    "pause-agent",
    "resume-agent",
    "verify",
    "receipts",
    "copy-policy",
    "copy-status",
    "connectors",
    "heartbeat",
    "summarize",
    "suggest",
    "quit",
    "job",
    "status",
    "cancel",
    "list",
    "undo",
    "redo",
    "compact",
    "clear",
    "interrupt",
    "new",
    "thread",
    "resume",
];

fn canonicalize_system_command_name(command: &str) -> String {
    let lower = command.trim().trim_start_matches('/').to_ascii_lowercase();
    match lower.as_str() {
        "pos" | "position" => "positions".to_string(),
        "expo" => "exposure".to_string(),
        "fund" | "funds" => "funding".to_string(),
        "riskbook" => "risk".to_string(),
        "pause" | "pause_agent" | "pauseagent" | "agent-pause" => "pause-agent".to_string(),
        "resume_agent" | "resumeagent" | "agent-resume" => "resume-agent".to_string(),
        "verify-receipt" => "verify".to_string(),
        "receipt" | "receipt-log" => "receipts".to_string(),
        "copypolicy" | "copy_policy" => "copy-policy".to_string(),
        "copystatus" | "copy_status" => "copy-status".to_string(),
        _ => lower,
    }
}

fn parse_information_sharing_scope(value: &str) -> InformationSharingScope {
    match value.trim().to_ascii_lowercase().as_str() {
        "none" => InformationSharingScope::None,
        "signals_and_execution" | "execution" => InformationSharingScope::SignalsAndExecution,
        "full_audit" | "full" => InformationSharingScope::FullAudit,
        _ => InformationSharingScope::SignalsOnly,
    }
}

fn levenshtein_distance(a: &str, b: &str) -> usize {
    let a_chars: Vec<char> = a.chars().collect();
    let b_chars: Vec<char> = b.chars().collect();

    if a_chars.is_empty() {
        return b_chars.len();
    }
    if b_chars.is_empty() {
        return a_chars.len();
    }

    let mut prev: Vec<usize> = (0..=b_chars.len()).collect();
    let mut curr = vec![0; b_chars.len() + 1];

    for (i, a_ch) in a_chars.iter().enumerate() {
        curr[0] = i + 1;
        for (j, b_ch) in b_chars.iter().enumerate() {
            let cost = usize::from(a_ch != b_ch);
            curr[j + 1] = (curr[j] + 1).min(prev[j + 1] + 1).min(prev[j] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }

    prev[b_chars.len()]
}

fn command_suggestions(command: &str) -> Vec<&'static str> {
    let normalized = canonicalize_system_command_name(command);
    if normalized.is_empty() {
        return Vec::new();
    }

    let mut ranked: Vec<(&'static str, usize)> = COMMAND_SUGGESTIONS
        .iter()
        .map(|candidate| (*candidate, levenshtein_distance(&normalized, candidate)))
        .collect();
    ranked.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(b.0)));

    let threshold = if normalized.len() <= 4 {
        1
    } else if normalized.len() <= 8 {
        2
    } else {
        max(3, normalized.len() / 3)
    };

    ranked
        .into_iter()
        .filter(|(candidate, distance)| {
            *distance <= threshold
                || candidate.starts_with(&normalized)
                || normalized.starts_with(*candidate)
        })
        .take(3)
        .map(|(candidate, _)| candidate)
        .collect()
}

fn unknown_command_message(command: &str) -> String {
    let suggestions = command_suggestions(command);
    if suggestions.is_empty() {
        return format!("Unknown command: {}. Try /help", command);
    }

    if suggestions.len() == 1 {
        return format!(
            "Unknown command: {}. Did you mean /{}? Try /help",
            command, suggestions[0]
        );
    }

    let formatted = suggestions
        .iter()
        .map(|suggestion| format!("/{}", suggestion))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "Unknown command: {}. Did you mean one of: {}? Try /help",
        command, formatted
    )
}

fn mask_hex_address(address: Option<&str>) -> String {
    let Some(value) = address else {
        return "not configured".to_string();
    };
    if value.len() <= 12 {
        return value.to_string();
    }
    if value.starts_with("0x") && value.len() >= 12 {
        let head = &value[..6];
        let tail = &value[value.len() - 4..];
        return format!("{}...{}", head, tail);
    }
    value.to_string()
}

#[derive(Debug, Clone)]
enum ConnectorState {
    Healthy,
    Degraded,
    Disabled,
    AuthFailed,
}

impl ConnectorState {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Healthy => "healthy",
            Self::Degraded => "degraded",
            Self::Disabled => "disabled",
            Self::AuthFailed => "auth_failed",
        }
    }
}

#[derive(Debug, Clone)]
struct ConnectorProbe {
    state: ConnectorState,
    detail: String,
}

fn effective_hyperliquid_api_base_url(settings: &Settings) -> String {
    if let Some(ref url) = settings.hyperliquid_runtime.api_base_url {
        if !url.trim().is_empty() {
            return url.trim_end_matches('/').to_string();
        }
    }
    if settings
        .hyperliquid_runtime
        .network
        .eq_ignore_ascii_case("mainnet")
    {
        "https://api.hyperliquid.xyz".to_string()
    } else {
        "https://api.hyperliquid-testnet.xyz".to_string()
    }
}

fn effective_hyperclaw_base_url() -> Option<String> {
    let candidates = [
        std::env::var("HYPERCLAW_BRIDGE_URL").ok(),
        std::env::var("HYPERCLAW_BASE_URL").ok(),
    ];

    for raw in candidates.into_iter().flatten() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if url::Url::parse(trimmed).is_ok() {
            return Some(trimmed.trim_end_matches('/').to_string());
        }
    }
    None
}

fn effective_hyperclaw_api_key() -> Option<String> {
    let candidates = [
        std::env::var("HYPERCLAW_API_KEY").ok(),
        std::env::var("MCP_API_KEY").ok(),
    ];
    for raw in candidates.into_iter().flatten() {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

async fn probe_hyperliquid_native(settings: &Settings) -> ConnectorProbe {
    let base_url = effective_hyperliquid_api_base_url(settings);
    let timeout_ms = settings.hyperliquid_runtime.timeout_ms.clamp(500, 15_000);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return ConnectorProbe {
                state: ConnectorState::Degraded,
                detail: format!("client init failed: {}", error),
            };
        }
    };

    let endpoint = format!("{}/info", base_url);
    let start = std::time::Instant::now();
    let response = client
        .post(&endpoint)
        .json(&serde_json::json!({ "type": "meta" }))
        .send()
        .await;
    let latency_ms = start.elapsed().as_millis();

    match response {
        Ok(resp) if resp.status().is_success() => ConnectorProbe {
            state: ConnectorState::Healthy,
            detail: format!("{} ({} ms)", endpoint, latency_ms),
        },
        Ok(resp) => ConnectorProbe {
            state: ConnectorState::Degraded,
            detail: format!("{} returned HTTP {}", endpoint, resp.status()),
        },
        Err(error) => ConnectorProbe {
            state: ConnectorState::Degraded,
            detail: format!("{} unreachable: {}", endpoint, error),
        },
    }
}

async fn probe_hyperclaw_bridge() -> ConnectorProbe {
    let Some(base_url) = effective_hyperclaw_base_url() else {
        return ConnectorProbe {
            state: ConnectorState::Disabled,
            detail: "set HYPERCLAW_BASE_URL (or HYPERCLAW_BRIDGE_URL)".to_string(),
        };
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return ConnectorProbe {
                state: ConnectorState::Degraded,
                detail: format!("client init failed: {}", error),
            };
        }
    };

    let health_url = format!("{}/api/health", base_url);
    let health_response = client.get(&health_url).send().await;
    if let Err(error) = health_response {
        return ConnectorProbe {
            state: ConnectorState::Degraded,
            detail: format!("{} unreachable: {}", health_url, error),
        };
    }

    let key = effective_hyperclaw_api_key();
    let mcp_url = format!("{}/api/mcp", base_url);
    let mut request = client
        .post(&mcp_url)
        .json(&serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }));
    if let Some(ref k) = key {
        request = request
            .header("x-api-key", k)
            .header("authorization", format!("Bearer {}", k));
    }

    match request.send().await {
        Ok(resp) if resp.status().is_success() => ConnectorProbe {
            state: ConnectorState::Healthy,
            detail: format!("{} (MCP authorized)", base_url),
        },
        Ok(resp) if resp.status() == reqwest::StatusCode::UNAUTHORIZED => ConnectorProbe {
            state: ConnectorState::AuthFailed,
            detail: format!("{} rejected API key", mcp_url),
        },
        Ok(resp) => ConnectorProbe {
            state: ConnectorState::Degraded,
            detail: format!("{} returned HTTP {}", mcp_url, resp.status()),
        },
        Err(error) => ConnectorProbe {
            state: ConnectorState::Degraded,
            detail: format!("{} unreachable: {}", mcp_url, error),
        },
    }
}

impl Agent {
    /// Handle job-related intents without turn tracking.
    pub(super) async fn handle_job_or_command(
        &self,
        intent: MessageIntent,
        message: &IncomingMessage,
    ) -> Result<SubmissionResult, Error> {
        // Send thinking status for non-trivial operations
        if let MessageIntent::CreateJob { .. } = &intent {
            let _ = self
                .channels
                .send_status(
                    &message.channel,
                    StatusUpdate::Thinking("Processing...".into()),
                    &message.metadata,
                )
                .await;
        }

        let response = match intent {
            MessageIntent::CreateJob {
                title,
                description,
                category,
            } => {
                self.handle_create_job(&message.user_id, title, description, category)
                    .await?
            }
            MessageIntent::CheckJobStatus { job_id } => {
                self.handle_check_status(&message.user_id, job_id).await?
            }
            MessageIntent::CancelJob { job_id } => {
                self.handle_cancel_job(&message.user_id, &job_id).await?
            }
            MessageIntent::ListJobs { filter } => {
                self.handle_list_jobs(&message.user_id, filter).await?
            }
            MessageIntent::HelpJob { job_id } => {
                self.handle_help_job(&message.user_id, &job_id).await?
            }
            MessageIntent::Command { command, args } => {
                match self
                    .handle_command(&message.user_id, &command, &args)
                    .await?
                {
                    Some(s) => s,
                    None => return Ok(SubmissionResult::Ok { message: None }), // Shutdown signal
                }
            }
            _ => "Unknown intent".to_string(),
        };
        Ok(SubmissionResult::response(response))
    }

    async fn handle_create_job(
        &self,
        user_id: &str,
        title: String,
        description: String,
        category: Option<String>,
    ) -> Result<String, Error> {
        // Create job context
        let job_id = self
            .context_manager
            .create_job_for_user(user_id, &title, &description)
            .await?;

        // Update category if provided
        if let Some(cat) = category {
            self.context_manager
                .update_context(job_id, |ctx| {
                    ctx.category = Some(cat);
                })
                .await?;
        }

        // Persist new job to database (fire-and-forget)
        if let Some(store) = self.store()
            && let Ok(ctx) = self.context_manager.get_context(job_id).await
        {
            let store = store.clone();
            tokio::spawn(async move {
                if let Err(e) = store.save_job(&ctx).await {
                    tracing::warn!("Failed to persist new job {}: {}", job_id, e);
                }
            });
        }

        // Schedule for execution
        self.scheduler.schedule(job_id).await?;

        Ok(format!(
            "Created job: {}\nID: {}\n\nThe job has been scheduled and is now running.",
            title, job_id
        ))
    }

    async fn handle_check_status(
        &self,
        user_id: &str,
        job_id: Option<String>,
    ) -> Result<String, Error> {
        match job_id {
            Some(id) => {
                let uuid = Uuid::parse_str(&id)
                    .map_err(|_| crate::error::JobError::NotFound { id: Uuid::nil() })?;

                let ctx = self.context_manager.get_context(uuid).await?;
                if ctx.user_id != user_id {
                    return Err(crate::error::JobError::NotFound { id: uuid }.into());
                }

                Ok(format!(
                    "Job: {}\nStatus: {:?}\nCreated: {}\nStarted: {}\nActual cost: {}",
                    ctx.title,
                    ctx.state,
                    ctx.created_at.format("%Y-%m-%d %H:%M:%S"),
                    ctx.started_at
                        .map(|t| t.format("%Y-%m-%d %H:%M:%S").to_string())
                        .unwrap_or_else(|| "Not started".to_string()),
                    ctx.actual_cost
                ))
            }
            None => {
                // Show summary of all jobs
                let summary = self.context_manager.summary_for(user_id).await;
                Ok(format!(
                    "Jobs summary:\n  Total: {}\n  In Progress: {}\n  Completed: {}\n  Failed: {}\n  Stuck: {}",
                    summary.total,
                    summary.in_progress,
                    summary.completed,
                    summary.failed,
                    summary.stuck
                ))
            }
        }
    }

    async fn handle_cancel_job(&self, user_id: &str, job_id: &str) -> Result<String, Error> {
        let uuid = Uuid::parse_str(job_id)
            .map_err(|_| crate::error::JobError::NotFound { id: Uuid::nil() })?;

        let ctx = self.context_manager.get_context(uuid).await?;
        if ctx.user_id != user_id {
            return Err(crate::error::JobError::NotFound { id: uuid }.into());
        }

        self.scheduler.stop(uuid).await?;

        Ok(format!("Job {} has been cancelled.", job_id))
    }

    async fn handle_list_jobs(
        &self,
        user_id: &str,
        _filter: Option<String>,
    ) -> Result<String, Error> {
        let jobs = self.context_manager.all_jobs_for(user_id).await;

        if jobs.is_empty() {
            return Ok("No jobs found.".to_string());
        }

        let mut output = String::from("Jobs:\n");
        for job_id in jobs {
            if let Ok(ctx) = self.context_manager.get_context(job_id).await
                && ctx.user_id == user_id
            {
                output.push_str(&format!("  {} - {} ({:?})\n", job_id, ctx.title, ctx.state));
            }
        }

        Ok(output)
    }

    async fn handle_help_job(&self, user_id: &str, job_id: &str) -> Result<String, Error> {
        let uuid = Uuid::parse_str(job_id)
            .map_err(|_| crate::error::JobError::NotFound { id: Uuid::nil() })?;

        let ctx = self.context_manager.get_context(uuid).await?;
        if ctx.user_id != user_id {
            return Err(crate::error::JobError::NotFound { id: uuid }.into());
        }

        if ctx.state == crate::context::JobState::Stuck {
            // Attempt recovery
            self.context_manager
                .update_context(uuid, |ctx| ctx.attempt_recovery())
                .await?
                .map_err(|s| crate::error::JobError::ContextError {
                    id: uuid,
                    reason: s,
                })?;

            // Reschedule
            self.scheduler.schedule(uuid).await?;

            Ok(format!(
                "Job {} was stuck. Attempting recovery (attempt #{}).",
                job_id,
                ctx.repair_attempts + 1
            ))
        } else {
            Ok(format!(
                "Job {} is not stuck (current state: {:?}). No help needed.",
                job_id, ctx.state
            ))
        }
    }

    /// Trigger a manual heartbeat check.
    pub(super) async fn process_heartbeat(&self) -> Result<SubmissionResult, Error> {
        let Some(workspace) = self.workspace() else {
            return Ok(SubmissionResult::error(
                "Heartbeat requires a workspace (database must be connected).",
            ));
        };

        let runner = crate::agent::HeartbeatRunner::new(
            crate::agent::HeartbeatConfig::default(),
            workspace.clone(),
            self.llm().clone(),
        );

        match runner.check_heartbeat().await {
            crate::agent::HeartbeatResult::Ok => Ok(SubmissionResult::ok_with_message(
                "Heartbeat: all clear, nothing needs attention.",
            )),
            crate::agent::HeartbeatResult::NeedsAttention(msg) => Ok(SubmissionResult::response(
                format!("Heartbeat findings:\n\n{}", msg),
            )),
            crate::agent::HeartbeatResult::Skipped => Ok(SubmissionResult::ok_with_message(
                "Heartbeat skipped: no HEARTBEAT.md checklist found in workspace.",
            )),
            crate::agent::HeartbeatResult::Failed(err) => Ok(SubmissionResult::error(format!(
                "Heartbeat failed: {}",
                err
            ))),
        }
    }

    /// Summarize the current thread's conversation.
    pub(super) async fn process_summarize(
        &self,
        session: Arc<Mutex<Session>>,
        thread_id: Uuid,
    ) -> Result<SubmissionResult, Error> {
        let messages = {
            let sess = session.lock().await;
            let thread = sess
                .threads
                .get(&thread_id)
                .ok_or_else(|| Error::from(crate::error::JobError::NotFound { id: thread_id }))?;
            thread.messages()
        };

        if messages.is_empty() {
            return Ok(SubmissionResult::ok_with_message(
                "Nothing to summarize (empty thread).",
            ));
        }

        // Build a summary prompt with the conversation
        let mut context = Vec::new();
        context.push(ChatMessage::system(
            "Summarize the conversation so far in 3-5 concise bullet points. \
             Focus on decisions made, actions taken, and key outcomes. \
             Be brief and factual.",
        ));
        // Include the conversation messages (truncate to last 20 to avoid context overflow)
        let start = if messages.len() > 20 {
            messages.len() - 20
        } else {
            0
        };
        context.extend_from_slice(&messages[start..]);
        context.push(ChatMessage::user("Summarize this conversation."));

        let request = crate::llm::CompletionRequest::new(context)
            .with_max_tokens(512)
            .with_temperature(0.3);

        match self.llm().complete(request).await {
            Ok(response) => Ok(SubmissionResult::response(format!(
                "Thread Summary:\n\n{}",
                response.content.trim()
            ))),
            Err(e) => Ok(SubmissionResult::error(format!("Summarize failed: {}", e))),
        }
    }

    /// Suggest next steps based on the current thread.
    pub(super) async fn process_suggest(
        &self,
        session: Arc<Mutex<Session>>,
        thread_id: Uuid,
    ) -> Result<SubmissionResult, Error> {
        let messages = {
            let sess = session.lock().await;
            let thread = sess
                .threads
                .get(&thread_id)
                .ok_or_else(|| Error::from(crate::error::JobError::NotFound { id: thread_id }))?;
            thread.messages()
        };

        if messages.is_empty() {
            return Ok(SubmissionResult::ok_with_message(
                "Nothing to suggest from (empty thread).",
            ));
        }

        let mut context = Vec::new();
        context.push(ChatMessage::system(
            "Based on the conversation so far, suggest 2-4 concrete next steps the user could take. \
             Be actionable and specific. Format as a numbered list.",
        ));
        let start = if messages.len() > 20 {
            messages.len() - 20
        } else {
            0
        };
        context.extend_from_slice(&messages[start..]);
        context.push(ChatMessage::user("What should I do next?"));

        let request = crate::llm::CompletionRequest::new(context)
            .with_max_tokens(512)
            .with_temperature(0.5);

        match self.llm().complete(request).await {
            Ok(response) => Ok(SubmissionResult::response(format!(
                "Suggested Next Steps:\n\n{}",
                response.content.trim()
            ))),
            Err(e) => Ok(SubmissionResult::error(format!("Suggest failed: {}", e))),
        }
    }

    async fn load_copytrading_profile_for_user(
        &self,
        user_id: &str,
    ) -> CopyTradingInitializationProfile {
        let settings = self.load_settings_for_user(user_id).await;
        let copy = settings.copytrading;
        CopyTradingInitializationProfile {
            max_allocation_usd: Decimal::from(copy.max_allocation_usd),
            per_trade_notional_cap_usd: Decimal::from(copy.per_trade_notional_cap_usd),
            max_leverage: Decimal::from(copy.max_leverage),
            symbol_allowlist: copy.symbol_allowlist,
            symbol_denylist: copy.symbol_denylist,
            max_slippage_bps: copy.max_slippage_bps,
            information_sharing_scope: parse_information_sharing_scope(
                &copy.information_sharing_scope,
            ),
        }
    }

    async fn load_settings_for_user(&self, user_id: &str) -> Settings {
        if let Some(store) = self.store()
            && let Ok(map) = store.get_all_settings(user_id).await
        {
            return Settings::from_db_map(&map);
        }
        Settings::default()
    }

    async fn render_connector_status_for_user(&self, user_id: &str) -> String {
        let settings = self.load_settings_for_user(user_id).await;
        let native = probe_hyperliquid_native(&settings).await;
        let bridge = probe_hyperclaw_bridge().await;

        format!(
            "## Connectors\n\n\
             | Connector | State | Detail |\n\
             | --- | --- | --- |\n\
             | Hyperliquid native API | {} | {} |\n\
             | HyperClaw bridge | {} | {} |",
            native.state.as_str(),
            native.detail,
            bridge.state.as_str(),
            bridge.detail
        )
    }

    async fn render_positions_status_for_user(&self, user_id: &str) -> Result<String, Error> {
        let settings = self.load_settings_for_user(user_id).await;
        let runtime = &settings.hyperliquid_runtime;
        let copy = &settings.copytrading;
        let connector_status = self.render_connector_status_for_user(user_id).await;

        let (receipt_count, last_receipt_at) = if let Some(store) = self.store() {
            let records = store.list_intent_audit_records(user_id, 50).await?;
            let last = records.first().map(|r| r.created_at);
            (records.len(), last)
        } else {
            (0usize, None)
        };

        let mut lines = vec![
            "## Positions".to_string(),
            String::new(),
            "| Field | Value |".to_string(),
            "| --- | --- |".to_string(),
            format!("| Network | {} |", runtime.network),
            format!(
                "| Execution policy | {} |",
                runtime.paper_live_policy.replace('_', " ")
            ),
            "| Data feed | Pending live position adapter |".to_string(),
            format!("| Mirrored receipts (last 50) | {} |", receipt_count),
            format!(
                "| Last mirrored receipt | {} |",
                last_receipt_at
                    .map(|ts| ts.format("%Y-%m-%d %H:%M:%S UTC").to_string())
                    .unwrap_or_else(|| "none".to_string())
            ),
            String::new(),
            "### Guardrails".to_string(),
            format!("- Allocation cap: {} USD", copy.max_allocation_usd),
            format!(
                "- Per-trade notional cap: {} USD",
                copy.per_trade_notional_cap_usd
            ),
            format!("- Leverage cap: {}x", copy.max_leverage),
            format!("- Slippage cap: {} bps", copy.max_slippage_bps),
            format!(
                "- Symbol allowlist: {}",
                if copy.symbol_allowlist.is_empty() {
                    "none".to_string()
                } else {
                    copy.symbol_allowlist.join(", ")
                }
            ),
            format!(
                "- Symbol denylist: {}",
                if copy.symbol_denylist.is_empty() {
                    "none".to_string()
                } else {
                    copy.symbol_denylist.join(", ")
                }
            ),
        ];

        if self.store().is_none() {
            lines.push(String::new());
            lines.push("Telemetry note: database store is not connected.".to_string());
        }
        lines.push(String::new());
        lines.push(connector_status);

        Ok(lines.join("\n"))
    }

    async fn render_vault_status_for_user(&self, user_id: &str) -> Result<String, Error> {
        let settings = self.load_settings_for_user(user_id).await;
        let wallet = &settings.wallet_vault_policy;
        let verification = &settings.verification_backend;
        let connector_status = self.render_connector_status_for_user(user_id).await;

        let (receipt_count, last_receipt_at) = if let Some(store) = self.store() {
            let records = store.list_intent_audit_records(user_id, 50).await?;
            let last = records.first().map(|r| r.created_at);
            (records.len(), last)
        } else {
            (0usize, None)
        };

        Ok(format!(
            "## Vault\n\n\
             | Field | Value |\n\
             | --- | --- |\n\
             | Custody mode | {} |\n\
             | Operator wallet | {} |\n\
             | User wallet | {} |\n\
             | Vault address | {} |\n\
             | Kill switch | {} ({}) |\n\
             | Verification backend | {} |\n\
             | Signed fallback receipts | {} |\n\
             | Mirrored receipts (last 50) | {} |\n\
             | Last mirrored receipt | {} |\n\n\
             Telemetry note: live vault telemetry adapter is pending.\n\n\
             {}",
            wallet.custody_mode,
            mask_hex_address(wallet.operator_wallet_address.as_deref()),
            mask_hex_address(wallet.user_wallet_address.as_deref()),
            mask_hex_address(wallet.vault_address.as_deref()),
            if wallet.kill_switch_enabled {
                "enabled"
            } else {
                "disabled"
            },
            wallet.kill_switch_behavior,
            verification.backend,
            if verification.fallback_require_signed_receipts {
                "required"
            } else {
                "optional"
            },
            receipt_count,
            last_receipt_at
                .map(|ts| ts.format("%Y-%m-%d %H:%M:%S UTC").to_string())
                .unwrap_or_else(|| "none".to_string()),
            connector_status,
        ))
    }

    async fn render_risk_status_for_user(&self, user_id: &str) -> Result<String, Error> {
        let settings = self.load_settings_for_user(user_id).await;
        let runtime = &settings.hyperliquid_runtime;
        let wallet = &settings.wallet_vault_policy;
        let copy = &settings.copytrading;
        let connector_status = self.render_connector_status_for_user(user_id).await;

        let (mirror_count, mirror_pnl_usd, fee_usd) = if let Some(store) = self.store() {
            let records = store.list_intent_audit_records(user_id, 100).await?;
            let mut pnl_total = Decimal::ZERO;
            let mut fee_total = Decimal::ZERO;
            for record in &records {
                if let Some(ref pnl) = record.mirrored_pnl_usd
                    && let Ok(value) = Decimal::from_str(pnl)
                {
                    pnl_total += value;
                }
                if let Some(ref fee) = record.revenue_share_fee_usd
                    && let Ok(value) = Decimal::from_str(fee)
                {
                    fee_total += value;
                }
            }
            (records.len(), pnl_total.normalize(), fee_total.normalize())
        } else {
            (0usize, Decimal::ZERO, Decimal::ZERO)
        };

        Ok(format!(
            "## Risk\n\n\
             | Control | Value |\n\
             | --- | --- |\n\
             | Network | {} |\n\
             | Paper/live policy | {} |\n\
             | Request timeout | {} ms |\n\
             | Max retries | {} |\n\
             | Retry backoff | {} ms |\n\
             | Max position size | {} USD |\n\
             | Leverage cap | {}x |\n\
             | Kill switch | {} ({}) |\n\
             | Copy allocation cap | {} USD |\n\
             | Copy per-trade cap | {} USD |\n\
             | Copy slippage cap | {} bps |\n\
             | Copy sharing scope | {} |\n\
             | Mirrored executions | {} |\n\
             | Mirrored PnL | {} USD |\n\
             | Revenue-share fees | {} USD |\n\n\
             Telemetry note: live risk feed integration is pending; policy checks are active.\n\n\
             {}",
            runtime.network,
            runtime.paper_live_policy,
            runtime.timeout_ms,
            runtime.max_retries,
            runtime.retry_backoff_ms,
            wallet.max_position_size_usd,
            wallet.leverage_cap,
            if wallet.kill_switch_enabled {
                "enabled"
            } else {
                "disabled"
            },
            wallet.kill_switch_behavior,
            copy.max_allocation_usd,
            copy.per_trade_notional_cap_usd,
            copy.max_slippage_bps,
            copy.information_sharing_scope,
            mirror_count,
            mirror_pnl_usd,
            fee_usd,
            connector_status,
        ))
    }

    async fn summarize_copytrade_audit_for_user(&self, user_id: &str) -> Result<String, Error> {
        let Some(store) = self.store() else {
            return Ok("Copytrade status unavailable: store not configured.".to_string());
        };

        let records = store.list_intent_audit_records(user_id, 100).await?;
        if records.is_empty() {
            return Ok("No mirrored execution receipts recorded yet.".to_string());
        }

        let mut pnl_total = Decimal::ZERO;
        let mut fee_total = Decimal::ZERO;
        let mut attribution_rows = 0usize;
        let mut complete_lineage = 0usize;

        for record in &records {
            if let Some(ref pnl) = record.mirrored_pnl_usd
                && let Ok(value) = Decimal::from_str(pnl)
            {
                pnl_total += value;
            }
            if let Some(ref fee) = record.revenue_share_fee_usd
                && let Ok(value) = Decimal::from_str(fee)
            {
                fee_total += value;
            }
            attribution_rows += record.provider_attributions.len();
            if record.signal_hash.is_some()
                && record.verification_hash.is_some()
                && record.settlement_hash.is_some()
            {
                complete_lineage += 1;
            }
        }

        Ok(format!(
            "Mirrored executions: {}\nComplete proof lineage: {}\nProvider attributions: {}\nMirrored PnL (USD): {}\nRevenue share fees (USD): {}",
            records.len(),
            complete_lineage,
            attribution_rows,
            pnl_total.normalize(),
            fee_total.normalize()
        ))
    }

    /// Handle system commands that bypass thread-state checks entirely.
    pub(super) async fn handle_system_command(
        &self,
        user_id: &str,
        command: &str,
        args: &[String],
    ) -> Result<SubmissionResult, Error> {
        let canonical_command = canonicalize_system_command_name(command);

        match canonical_command.as_str() {
            "help" => Ok(SubmissionResult::response(concat!(
                "System:\n",
                "  /help             Show this help\n",
                "  /model [name]     Show or switch the active model\n",
                "  /version          Show version info\n",
                "  /tools            List available tools\n",
                "  /debug            Toggle debug mode\n",
                "  /ping             Connectivity check\n",
                "\n",
                "Jobs:\n",
                "  /job <desc>       Create a new job\n",
                "  /status [id]      Check job status\n",
                "  /cancel <id>      Cancel a job\n",
                "  /list             List all jobs\n",
                "\n",
                "Session:\n",
                "  /undo             Undo last turn\n",
                "  /redo             Redo undone turn\n",
                "  /compact          Compress context window\n",
                "  /clear            Clear current thread\n",
                "  /interrupt        Stop current operation\n",
                "  /new              New conversation thread\n",
                "  /thread <id>      Switch to thread\n",
                "  /resume <id>      Resume from checkpoint\n",
                "\n",
                "Agent:\n",
                "  /heartbeat        Run heartbeat check\n",
                "  /summarize        Summarize current thread\n",
                "  /suggest          Suggest next steps\n",
                "\n",
                "LiquidClaw:\n",
                "  /positions        Show positions workflow\n",
                "  /exposure         Show exposure workflow\n",
                "  /funding          Show funding workflow\n",
                "  /vault            Show vault workflow\n",
                "  /risk             Show risk workflow\n",
                "  /pause-agent      Pause trading workflow\n",
                "  /resume-agent     Resume trading workflow\n",
                "  /verify <id>      Verify a receipt\n",
                "  /receipts <id>    List receipts for an agent\n",
                "  /copy-policy ...  Compile deterministic copytrading checks\n",
                "  /copy-status      Show mirrored PnL/fee attribution summary\n",
                "  /connectors       Show HyperClaw + Hyperliquid connector health\n",
                "\n",
                "  /quit             Exit",
            ))),

            "ping" => Ok(SubmissionResult::response("pong!")),

            "version" => Ok(SubmissionResult::response(format!(
                "{} v{}",
                env!("CARGO_PKG_NAME"),
                env!("CARGO_PKG_VERSION")
            ))),

            "tools" => {
                let tools = self.tools().list().await;
                Ok(SubmissionResult::response(format!(
                    "Available tools: {}",
                    tools.join(", ")
                )))
            }

            "debug" => {
                // Debug toggle is handled client-side in the REPL.
                // For non-REPL channels, just acknowledge.
                Ok(SubmissionResult::ok_with_message(
                    "Debug toggle is handled by your client.",
                ))
            }

            "model" => {
                let current = self.llm().active_model_name();

                if args.is_empty() {
                    // Show current model and list available models
                    let mut out = format!("Active model: {}\n", current);
                    match self.llm().list_models().await {
                        Ok(models) if !models.is_empty() => {
                            out.push_str("\nAvailable models:\n");
                            for m in &models {
                                let marker = if *m == current { " (active)" } else { "" };
                                out.push_str(&format!("  {}{}\n", m, marker));
                            }
                            out.push_str("\nUse /model <name> to switch.");
                        }
                        Ok(_) => {
                            out.push_str(
                                "\nCould not fetch model list. Use /model <name> to switch.",
                            );
                        }
                        Err(e) => {
                            out.push_str(&format!(
                                "\nCould not fetch models: {}. Use /model <name> to switch.",
                                e
                            ));
                        }
                    }
                    Ok(SubmissionResult::response(out))
                } else {
                    let requested = &args[0];

                    // Validate the model exists
                    match self.llm().list_models().await {
                        Ok(models) if !models.is_empty() => {
                            if !models.iter().any(|m| m == requested) {
                                return Ok(SubmissionResult::error(format!(
                                    "Unknown model: {}. Available models:\n  {}",
                                    requested,
                                    models.join("\n  ")
                                )));
                            }
                        }
                        Ok(_) => {
                            // Empty model list, can't validate but try anyway
                        }
                        Err(e) => {
                            tracing::warn!("Could not fetch model list for validation: {}", e);
                        }
                    }

                    match self.llm().set_model(requested) {
                        Ok(()) => Ok(SubmissionResult::response(format!(
                            "Switched model to: {}",
                            requested
                        ))),
                        Err(e) => Ok(SubmissionResult::error(format!(
                            "Failed to switch model: {}",
                            e
                        ))),
                    }
                }
            }

            "positions" => Ok(SubmissionResult::response(
                self.render_positions_status_for_user(user_id).await?,
            )),

            "exposure" => Ok(SubmissionResult::response(
                "Exposure workflow is available. Live exposure aggregation is pending.",
            )),

            "funding" => Ok(SubmissionResult::response(
                "Funding workflow is available. Live funding-rate integration is pending.",
            )),

            "vault" => Ok(SubmissionResult::response(
                self.render_vault_status_for_user(user_id).await?,
            )),

            "risk" => Ok(SubmissionResult::response(
                self.render_risk_status_for_user(user_id).await?,
            )),

            "pause-agent" => Ok(SubmissionResult::ok_with_message(
                "Pause workflow accepted. Runtime pause controls are not wired yet.",
            )),

            "resume-agent" => Ok(SubmissionResult::ok_with_message(
                "Resume workflow accepted. Runtime resume controls are not wired yet.",
            )),

            "verify" => {
                let Some(receipt_id) = args.first() else {
                    return Ok(SubmissionResult::error("Usage: /verify <receipt-id>"));
                };
                Ok(SubmissionResult::response(format!(
                    "Verify workflow queued for receipt {}. Verification backend integration is pending.",
                    receipt_id
                )))
            }

            "receipts" => {
                let Some(agent_id) = args.first() else {
                    return Ok(SubmissionResult::error("Usage: /receipts <agent-id>"));
                };
                Ok(SubmissionResult::response(format!(
                    "Receipts workflow queued for agent {}. Receipt index integration is pending.",
                    agent_id
                )))
            }

            "copy-policy" => {
                if args.is_empty() {
                    return Ok(SubmissionResult::error(
                        "Usage: /copy-policy <natural-language policy text>",
                    ));
                }

                let policy = args.join(" ");
                let profile = self.load_copytrading_profile_for_user(user_id).await;
                let compiled = compile_copytrade_policy(&policy, &profile).map_err(|e| {
                    Error::Config(ConfigError::InvalidValue {
                        key: "copytrading.policy".to_string(),
                        message: e.to_string(),
                    })
                })?;
                let rendered =
                    serde_json::to_string_pretty(&compiled).unwrap_or_else(|_| "{}".to_string());
                Ok(SubmissionResult::response(format!(
                    "Compiled copytrading policy:\n{}",
                    rendered
                )))
            }

            "copy-status" => Ok(SubmissionResult::response(
                self.summarize_copytrade_audit_for_user(user_id).await?,
            )),

            "connectors" => Ok(SubmissionResult::response(
                self.render_connector_status_for_user(user_id).await,
            )),

            _ => Ok(SubmissionResult::error(unknown_command_message(command))),
        }
    }

    /// Handle legacy command routing from the Router (job commands that go through
    /// process_user_input -> router -> handle_job_or_command -> here).
    pub(super) async fn handle_command(
        &self,
        user_id: &str,
        command: &str,
        args: &[String],
    ) -> Result<Option<String>, Error> {
        // System commands are now handled directly via Submission::SystemCommand,
        // but the router may still send us unknown /commands.
        match self.handle_system_command(user_id, command, args).await? {
            SubmissionResult::Response { content } => Ok(Some(content)),
            SubmissionResult::Ok { message } => Ok(message),
            SubmissionResult::Error { message } => Ok(Some(format!("Error: {}", message))),
            _ => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        canonicalize_system_command_name, command_suggestions, levenshtein_distance,
        mask_hex_address, unknown_command_message,
    };

    #[test]
    fn test_command_alias_canonicalization() {
        assert_eq!(canonicalize_system_command_name("/pos"), "positions");
        assert_eq!(
            canonicalize_system_command_name("pause_agent"),
            "pause-agent"
        );
        assert_eq!(
            canonicalize_system_command_name("/verify-receipt"),
            "verify"
        );
        assert_eq!(canonicalize_system_command_name("receipt"), "receipts");
    }

    #[test]
    fn test_levenshtein_distance_basic() {
        assert_eq!(levenshtein_distance("positions", "positions"), 0);
        assert_eq!(levenshtein_distance("positons", "positions"), 1);
        assert_eq!(levenshtein_distance("risk", "vault"), 5);
    }

    #[test]
    fn test_typo_suggestions_for_ws2_commands() {
        let suggestions = command_suggestions("positons");
        assert!(!suggestions.is_empty());
        assert_eq!(suggestions[0], "positions");

        let suggestions = command_suggestions("pauze-agent");
        assert!(!suggestions.is_empty());
        assert_eq!(suggestions[0], "pause-agent");
    }

    #[test]
    fn test_unknown_command_message_includes_help_and_candidates() {
        let message = unknown_command_message("receitps");
        assert!(message.contains("Unknown command: receitps."));
        assert!(message.contains("/receipts"));
        assert!(message.contains("Try /help"));

        let message = unknown_command_message("zzzzzzzzzz");
        assert!(message.contains("Try /help"));
    }

    #[test]
    fn test_mask_hex_address() {
        assert_eq!(mask_hex_address(None), "not configured");
        assert_eq!(
            mask_hex_address(Some("0x1234567890abcdef1234567890abcdef12345678")),
            "0x1234...5678"
        );
        assert_eq!(mask_hex_address(Some("abc")), "abc");
    }
}
