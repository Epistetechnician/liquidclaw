const state = {
  bootstrap: null,
  walletAddress: "",
  chainId: "",
  sessionId: "",
  challengeMessage: "",
  pollTimer: null,
  progress: 6,
};

const el = {
  bootstrapStatus: document.getElementById("bootstrap-status"),
  walletAddress: document.getElementById("wallet-address"),
  walletChainId: document.getElementById("wallet-chain-id"),
  privyUserId: document.getElementById("privy-user-id"),
  connectWalletBtn: document.getElementById("connect-wallet-btn"),
  walletError: document.getElementById("wallet-error"),
  configForm: document.getElementById("config-form"),
  launchSessionBtn: document.getElementById("launch-session-btn"),
  configError: document.getElementById("config-error"),
  loadingPanel: document.getElementById("loading-panel"),
  loadingTitle: document.getElementById("loading-title"),
  loadingCopy: document.getElementById("loading-copy"),
  loadingError: document.getElementById("loading-error"),
  sessionKv: document.getElementById("session-kv"),
  readyActions: document.getElementById("ready-actions"),
  openInstanceLink: document.getElementById("open-instance-link"),
  loaderProgressFill: document.getElementById("loader-progress-fill"),
};

async function main() {
  bindEvents();
  try {
    const bootstrap = await fetchJson("/api/frontdoor/bootstrap");
    state.bootstrap = bootstrap;
    if (!bootstrap.enabled) {
      setBootstrapStatus("Frontdoor mode is disabled for this gateway.", "warn");
      disableLaunch("Frontdoor disabled");
      return;
    }
    setBootstrapStatus(
      "Gateway ready. Connect wallet and sign challenge to launch your enclave.",
      "ok"
    );
  } catch (err) {
    setBootstrapStatus("Failed to load gateway bootstrap.", "warn");
    disableLaunch("Bootstrap unavailable");
    el.walletError.textContent = "Bootstrap failed: " + String(err.message || err);
  }
}

function bindEvents() {
  el.connectWalletBtn.addEventListener("click", async () => {
    el.walletError.textContent = "";
    try {
      await connectWallet();
    } catch (err) {
      el.walletError.textContent = String(err.message || err);
    }
  });

  el.configForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    el.configError.textContent = "";
    el.loadingError.textContent = "";

    if (!state.walletAddress) {
      el.configError.textContent = "Connect wallet first.";
      return;
    }

    if (!state.bootstrap || !state.bootstrap.enabled) {
      el.configError.textContent = "Frontdoor flow is not enabled.";
      return;
    }

    try {
      el.launchSessionBtn.disabled = true;
      const cfg = readConfig();
      const challenge = await fetchJson("/api/frontdoor/challenge", {
        method: "POST",
        body: {
          wallet_address: state.walletAddress,
          privy_user_id: normalizedPrivyId(),
          chain_id: parseChainId(state.chainId),
        },
      });

      state.sessionId = challenge.session_id;
      state.challengeMessage = challenge.message;
      advanceLoading("Challenge created. Awaiting wallet signature...", 22);
      showLoadingPanel();

      const signature = await signMessage(challenge.message, state.walletAddress);
      advanceLoading("Signature accepted. Starting enclave provisioning...", 38);

      await fetchJson("/api/frontdoor/verify", {
        method: "POST",
        body: {
          session_id: challenge.session_id,
          wallet_address: state.walletAddress,
          privy_user_id: normalizedPrivyId(),
          message: challenge.message,
          signature,
          config: cfg,
        },
      });

      renderSessionKv({
        wallet: state.walletAddress,
        session: challenge.session_id,
        version: challenge.version,
      });
      startPolling();
    } catch (err) {
      el.launchSessionBtn.disabled = false;
      const message = String(err.message || err);
      el.loadingError.textContent = message;
      el.configError.textContent = message;
      el.loadingTitle.textContent = "Provisioning failed";
      el.loadingCopy.textContent = "Fix the configuration and retry.";
    }
  });
}

async function connectWallet() {
  if (!window.ethereum) {
    throw new Error(
      "No EVM wallet provider detected. Open with a Privy-compatible wallet provider."
    );
  }

  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  if (!accounts || !accounts[0]) {
    throw new Error("Wallet provider did not return an account.");
  }

  const chainId = await window.ethereum.request({ method: "eth_chainId" });
  state.walletAddress = String(accounts[0]).toLowerCase();
  state.chainId = String(chainId || "");

  el.walletAddress.value = state.walletAddress;
  el.walletChainId.value = state.chainId;
}

async function signMessage(message, walletAddress) {
  if (!window.ethereum) {
    throw new Error("Wallet provider unavailable for signing.");
  }
  const signature = await window.ethereum.request({
    method: "personal_sign",
    params: [message, walletAddress],
  });
  if (!signature || typeof signature !== "string") {
    throw new Error("Wallet signature failed.");
  }
  return signature;
}

function readConfig() {
  const profileName = document.getElementById("profile-name").value.trim();
  const hyperliquidNetwork = document.getElementById("hyperliquid-network").value;
  const paperLivePolicy = document.getElementById("paper-live-policy").value;
  const maxPosition = Number(document.getElementById("max-position-usd").value);
  const leverageCap = Number(document.getElementById("leverage-cap").value);
  const enableMemory = document.getElementById("enable-memory").checked;
  const acceptTerms = document.getElementById("accept-terms").checked;

  if (!profileName) throw new Error("Profile name is required.");
  if (!acceptTerms) throw new Error("Risk acknowledgement is required.");
  if (!Number.isFinite(maxPosition) || maxPosition <= 0) {
    throw new Error("Max position must be greater than 0.");
  }
  if (!Number.isFinite(leverageCap) || leverageCap < 1 || leverageCap > 20) {
    throw new Error("Leverage cap must be between 1 and 20.");
  }

  return {
    profile_name: profileName,
    hyperliquid_network: hyperliquidNetwork,
    paper_live_policy: paperLivePolicy,
    max_position_size_usd: Math.floor(maxPosition),
    leverage_cap: Math.floor(leverageCap),
    enable_memory: enableMemory,
    accept_terms: acceptTerms,
  };
}

function showLoadingPanel() {
  el.loadingPanel.classList.remove("hidden");
  el.readyActions.classList.add("hidden");
  el.openInstanceLink.href = "#";
}

function startPolling() {
  stopPolling();
  const intervalMs = Number(state.bootstrap && state.bootstrap.poll_interval_ms) || 1500;
  const poll = async () => {
    try {
      const session = await fetchJson(
        "/api/frontdoor/session/" + encodeURIComponent(state.sessionId)
      );
      handleSessionStatus(session);
      if (session.status === "ready" || session.status === "failed" || session.status === "expired") {
        stopPolling();
        return;
      }
    } catch (err) {
      el.loadingError.textContent = "Status poll failed: " + String(err.message || err);
    }
    state.pollTimer = setTimeout(poll, intervalMs);
  };
  poll();
}

function stopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
}

function handleSessionStatus(session) {
  renderSessionKv({
    wallet: session.wallet_address,
    session: session.session_id,
    version: session.version,
    status: session.status,
    profile: session.profile_name,
  });

  if (session.status === "provisioning") {
    advanceLoading(session.detail || "Provisioning in progress...", Math.min(state.progress + 12, 86));
    return;
  }

  if (session.status === "ready" && session.instance_url) {
    advanceLoading("Enclave ready. Redirecting...", 100);
    el.loadingTitle.textContent = "Your enclaved interface is live";
    el.loadingCopy.textContent = "Launching your dedicated LiquidClaw instance now.";
    el.openInstanceLink.href = session.instance_url;
    el.readyActions.classList.remove("hidden");
    setTimeout(() => {
      window.location.assign(session.instance_url);
    }, 1400);
    return;
  }

  const err = session.error || session.detail || "Provisioning failed.";
  el.loadingTitle.textContent = "Provisioning failed";
  el.loadingCopy.textContent = "No enclave was launched for this session.";
  el.loadingError.textContent = err;
}

function advanceLoading(message, progress) {
  state.progress = progress;
  el.loaderProgressFill.style.width = String(progress) + "%";
  el.loadingTitle.textContent = message;
}

function renderSessionKv(model) {
  const rows = [];
  if (model.wallet) rows.push("<p><strong>Wallet:</strong> " + escapeHtml(model.wallet) + "</p>");
  if (model.session) rows.push("<p><strong>Session:</strong> " + escapeHtml(model.session) + "</p>");
  if (model.version) rows.push("<p><strong>Version:</strong> v" + escapeHtml(String(model.version)) + "</p>");
  if (model.profile) rows.push("<p><strong>Profile:</strong> " + escapeHtml(String(model.profile)) + "</p>");
  if (model.status) rows.push("<p><strong>Status:</strong> " + escapeHtml(String(model.status)) + "</p>");
  el.sessionKv.innerHTML = rows.join("");
}

function setBootstrapStatus(message, tone) {
  el.bootstrapStatus.textContent = message;
  el.bootstrapStatus.classList.remove("ok", "warn");
  if (tone) el.bootstrapStatus.classList.add(tone);
}

function disableLaunch(reason) {
  el.connectWalletBtn.disabled = true;
  el.launchSessionBtn.disabled = true;
  el.configError.textContent = reason;
}

function normalizedPrivyId() {
  const value = String(el.privyUserId.value || "").trim();
  return value || null;
}

function parseChainId(value) {
  const v = String(value || "").trim();
  if (!v) return null;
  if (v.startsWith("0x")) {
    const parsed = parseInt(v, 16);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parsed = parseInt(v, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

async function fetchJson(url, options) {
  const opts = Object.assign({ method: "GET" }, options || {});
  opts.headers = Object.assign({}, opts.headers || {});
  if (opts.body && typeof opts.body === "object") {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const text = await res.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch (_) {
      payload = null;
    }
  }
  if (!res.ok) {
    const detail =
      (payload && (payload.error || payload.message || payload.detail)) ||
      text ||
      (res.status + " " + res.statusText);
    throw new Error(detail);
  }
  return payload;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

main();
