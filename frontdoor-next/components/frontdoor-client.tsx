"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  defaultFormState,
  parseConfig,
  syncUserWalletForCustody
} from "@/lib/frontdoor-config";
import {
  fetchJson,
  parseChainId,
  requiredChainIdForHost,
  sanitizeRedirectUrl,
  toHexUtf8
} from "@/lib/frontdoor-client-utils";
import type {
  BootstrapResponse,
  ChallengeResponse,
  FrontdoorFormState,
  SessionResponse,
  VerifyResponse
} from "@/lib/frontdoor-types";

type EthRequestArguments = {
  method: string;
  params?: unknown[] | Record<string, unknown>;
};

type EthereumProvider = {
  isMetaMask?: boolean;
  isCoinbaseWallet?: boolean;
  isBraveWallet?: boolean;
  request: (args: EthRequestArguments) => Promise<unknown>;
};

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

type PrivyClient = {
  initialize: () => Promise<void>;
  user: {
    get: () => Promise<{ user?: PrivyUser } | null>;
  };
  auth: {
    logout: () => Promise<void>;
    siwe: {
      init: (
        wallet: Record<string, string | undefined>,
        domain: string,
        uri: string
      ) => Promise<{ message: string }>;
      loginWithSiwe: (
        signature: string,
        wallet: Record<string, string | undefined>,
        message: string
      ) => Promise<{ user?: PrivyUser }>;
    };
  };
  getIdentityToken: () => Promise<string | null>;
  getAccessToken: () => Promise<string | null>;
};

type PrivyUser = {
  id?: string;
  linked_accounts?: Array<{
    type?: string;
    chain_type?: string;
    address?: string;
  }>;
};

type LoaderTone = "ok" | "warn";

type SessionSummary = {
  wallet?: string;
  session?: string;
  version?: number;
  status?: string;
  profile?: string;
  appId?: string;
  verifyUrl?: string;
};

const PRIVY_APP_ID_FALLBACK = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
const PRIVY_CLIENT_ID_FALLBACK = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID ?? "";

export function FrontdoorClient() {
  const [bootstrap, setBootstrap] = useState<BootstrapResponse | null>(null);
  const [bootstrapMessage, setBootstrapMessage] = useState<string>("Loading gateway configuration...");
  const [bootstrapTone, setBootstrapTone] = useState<LoaderTone>("ok");

  const [walletAddress, setWalletAddress] = useState<string>("");
  const [chainId, setChainId] = useState<string>("");
  const [walletError, setWalletError] = useState<string>("");
  const [privyStatus, setPrivyStatus] = useState<string>("Not authenticated");
  const [privyUserId, setPrivyUserId] = useState<string>("");
  const [privyIdentityToken, setPrivyIdentityToken] = useState<string>("");
  const [privyAccessToken, setPrivyAccessToken] = useState<string>("");

  const [config, setConfig] = useState<FrontdoorFormState>(() => defaultFormState());
  const [configError, setConfigError] = useState<string>("");

  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [isLaunching, setIsLaunching] = useState<boolean>(false);
  const [loadingPanelVisible, setLoadingPanelVisible] = useState<boolean>(false);
  const [loadingTitle, setLoadingTitle] = useState<string>("Spinning up your personal enclave...");
  const [loadingCopy, setLoadingCopy] = useState<string>(
    "Allocating isolated runtime, sealing session config, and syncing gateway policies."
  );
  const [loadingError, setLoadingError] = useState<string>("");
  const [progress, setProgress] = useState<number>(8);
  const [readyInstanceUrl, setReadyInstanceUrl] = useState<string>("");
  const [readyVerifyUrl, setReadyVerifyUrl] = useState<string>("");
  const [sessionSummary, setSessionSummary] = useState<SessionSummary>({});

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const providerRef = useRef<EthereumProvider | null>(null);
  const privyClientRef = useRef<PrivyClient | null>(null);

  const privyRequired = Boolean(bootstrap?.require_privy);
  const launchBlocked = !bootstrap?.enabled || isLaunching;
  const readyActionsVisible = Boolean(readyInstanceUrl);

  const mandatorySteps = useMemo(() => bootstrap?.mandatory_steps ?? [], [bootstrap?.mandatory_steps]);

  const clearPoll = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const clearRedirect = useCallback(() => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const bootstrapPayload = await fetchJson<BootstrapResponse>("/api/frontdoor/bootstrap");
        setBootstrap(bootstrapPayload);

        if (!bootstrapPayload.enabled) {
          setBootstrapTone("warn");
          setBootstrapMessage("Frontdoor mode is disabled for this gateway.");
          return;
        }

        if (bootstrapPayload.require_privy) {
          const appId = bootstrapPayload.privy_app_id || PRIVY_APP_ID_FALLBACK;
          if (!appId) {
            setBootstrapTone("warn");
            setBootstrapMessage("Privy is required but no Privy app id is configured.");
            return;
          }
        }

        setBootstrapTone("ok");
        setBootstrapMessage(
          "Gateway ready. Complete wallet + Privy auth, then sign launch authorization."
        );
      } catch (error) {
        setBootstrapTone("warn");
        setBootstrapMessage("Failed to load gateway bootstrap.");
        setWalletError(error instanceof Error ? error.message : "Bootstrap request failed.");
      }
    })();

    return () => {
      clearPoll();
      clearRedirect();
    };
  }, [clearPoll, clearRedirect]);

  useEffect(() => {
    setConfig((previous) => syncUserWalletForCustody(previous, walletAddress));
  }, [walletAddress]);

  const updateField = useCallback(
    <K extends keyof FrontdoorFormState>(key: K, value: FrontdoorFormState[K]) => {
      setConfig((previous) => ({ ...previous, [key]: value }));
    },
    []
  );

  const setLoadingPhase = useCallback((title: string, copy: string, nextProgress: number) => {
    setLoadingTitle(title);
    setLoadingCopy(copy);
    setProgress(nextProgress);
  }, []);

  const connectWalletAndAuthenticate = async () => {
    setWalletError("");
    setIsConnecting(true);

    try {
      if (!window.ethereum) {
        throw new Error("No EVM wallet provider detected in this browser.");
      }
      providerRef.current = window.ethereum;

      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts"
      })) as string[];

      if (!Array.isArray(accounts) || !accounts[0]) {
        throw new Error("Wallet provider did not return an account.");
      }

      const firstAddress = String(accounts[0]).trim();
      if (!/^0x[a-fA-F0-9]{40}$/.test(firstAddress)) {
        throw new Error("Wallet provider returned an invalid EVM address.");
      }

      const currentChainId = String(
        (await window.ethereum.request({ method: "eth_chainId" })) ?? ""
      );
      const ensuredChainId = await ensureExpectedChain(window.ethereum, currentChainId);

      setWalletAddress(firstAddress.toLowerCase());
      setChainId(ensuredChainId);

      if (privyRequired) {
        setPrivyStatus("Authenticating with Privy SIWE...");
        await authenticateWithPrivySiwe(
          firstAddress,
          ensuredChainId,
          bootstrap,
          window.location.hostname,
          window.location.origin
        );
        setPrivyStatus("Authenticated");
      } else {
        setPrivyStatus("Privy optional");
      }
    } catch (error) {
      setPrivyStatus("Authentication failed");
      setWalletError(error instanceof Error ? error.message : "Wallet authentication failed.");
    } finally {
      setIsConnecting(false);
    }
  };

  const startPolling = useCallback(
    (sessionId: string) => {
      clearPoll();

      const intervalMs = Number(bootstrap?.poll_interval_ms) || 1500;
      const poll = async () => {
        try {
          const session = await fetchJson<SessionResponse>(
            `/api/frontdoor/session/${encodeURIComponent(sessionId)}`
          );

          setSessionSummary({
            wallet: session.wallet_address,
            session: session.session_id,
            version: session.version,
            status: session.status,
            profile: session.profile_name ?? undefined,
            appId: session.eigen_app_id ?? undefined,
            verifyUrl: session.verify_url ?? undefined
          });

          if (session.status === "provisioning") {
            setLoadingTitle(session.detail || "Provisioning dedicated enclave...");
            setLoadingCopy("Waiting for runtime bootstrap and policy import.");
            setProgress((previous) => Math.min(previous + 12, 86));
          }

          if (session.status === "ready" && (session.instance_url || session.verify_url)) {
            const destination = sanitizeRedirectUrl(session.instance_url ?? session.verify_url ?? null);
            if (!destination) {
              setLoadingTitle("Provisioning returned an invalid URL");
              setLoadingCopy("Refusing redirect because destination is not http/https.");
              setLoadingError("Invalid destination URL from provisioning backend.");
              setIsLaunching(false);
              clearPoll();
              return;
            }

            const safeVerifyUrl = sanitizeRedirectUrl(session.verify_url);
            setReadyInstanceUrl(destination);
            setReadyVerifyUrl(safeVerifyUrl ?? "");
            setLoadingPhase(
              "Your enclaved interface is live",
              "Launching your dedicated LiquidClaw instance now.",
              100
            );
            clearPoll();
            clearRedirect();
            redirectTimerRef.current = setTimeout(() => {
              window.location.assign(destination);
            }, 1400);
            setIsLaunching(false);
            return;
          }

          if (session.status === "failed" || session.status === "expired") {
            setLoadingTitle("Provisioning failed");
            setLoadingCopy("No enclave was launched for this session.");
            setLoadingError(session.error || session.detail || "Provisioning failed.");
            setIsLaunching(false);
            clearPoll();
            return;
          }
        } catch (error) {
          setLoadingError(error instanceof Error ? error.message : "Session polling failed.");
        }

        pollTimerRef.current = setTimeout(poll, intervalMs);
      };

      void poll();
    },
    [bootstrap?.poll_interval_ms, clearPoll, clearRedirect, setLoadingPhase]
  );

  const launchSession = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setConfigError("");
      setLoadingError("");
      setReadyInstanceUrl("");
      setReadyVerifyUrl("");
      clearRedirect();

      if (!walletAddress) {
        setConfigError("Connect wallet first.");
        return;
      }
      if (!bootstrap?.enabled) {
        setConfigError("Frontdoor flow is not enabled.");
        return;
      }
      if (privyRequired) {
        if (!privyUserId) {
          setConfigError("Privy authentication is required.");
          return;
        }
        if (!privyIdentityToken && !privyAccessToken) {
          setConfigError("Privy token unavailable. Re-authenticate.");
          return;
        }
      }

      setIsLaunching(true);
      setLoadingPanelVisible(true);
      setLoadingPhase(
        "Creating authorization challenge...",
        "Preparing a signed intent for enclave provisioning.",
        18
      );

      try {
        const parsedConfig = parseConfig(config, walletAddress);

        const challenge = await fetchJson<ChallengeResponse>("/api/frontdoor/challenge", {
          method: "POST",
          body: {
            wallet_address: walletAddress,
            privy_user_id: normalizedPrivyId(privyUserId),
            chain_id: parseChainId(chainId)
          }
        });

        setSessionSummary({
          wallet: challenge.wallet_address,
          session: challenge.session_id,
          version: challenge.version,
          status: "awaiting_signature"
        });

        setLoadingPhase(
          "Challenge created. Awaiting wallet signature...",
          "Sign the authorization message in your wallet to continue.",
          34
        );

        const provider = providerRef.current;
        if (!provider) {
          throw new Error("Wallet provider unavailable for signing.");
        }

        const signature = await signMessage(provider, challenge.message, walletAddress);

        setLoadingPhase(
          "Signature accepted. Starting enclave provisioning...",
          "Provisioning dedicated runtime infrastructure for your session.",
          46
        );

        await fetchJson<VerifyResponse>("/api/frontdoor/verify", {
          method: "POST",
          body: {
            session_id: challenge.session_id,
            wallet_address: walletAddress,
            privy_user_id: normalizedPrivyId(privyUserId),
            privy_identity_token: optionalToken(privyIdentityToken),
            privy_access_token: optionalToken(privyAccessToken),
            message: challenge.message,
            signature,
            config: parsedConfig
          }
        });

        setLoadingPhase(
          "Provisioning dedicated enclave...",
          "Applying runtime settings and waiting for health checks.",
          58
        );

        startPolling(challenge.session_id);
      } catch (error) {
        setIsLaunching(false);
        setLoadingTitle("Provisioning failed");
        setLoadingCopy("Fix the configuration and retry.");
        setLoadingError(error instanceof Error ? error.message : "Session launch failed.");
        setConfigError(error instanceof Error ? error.message : "Session launch failed.");
      }
    },
    [
      bootstrap?.enabled,
      chainId,
      clearRedirect,
      config,
      privyAccessToken,
      privyIdentityToken,
      privyRequired,
      privyUserId,
      setLoadingPhase,
      startPolling,
      walletAddress
    ]
  );

  return (
    <main className="frontdoor-shell">
      <div className="bg-noise" />
      <section className="hero-card">
        <p className="eyebrow">LiquidClaw Live Gateway</p>
        <h1>Create Your Enclaved Agent Session</h1>
        <p className="hero-copy">
          Connect wallet, sign an authorization message, complete mandatory configuration, and
          launch a dedicated Hyperliquid-ready enclave.
        </p>
        <div className={`status-strip ${bootstrapTone}`}>{bootstrapMessage}</div>
        {mandatorySteps.length > 0 ? (
          <div className="step-strip">
            {mandatorySteps.map((step) => (
              <span key={step}>{step.replaceAll("_", " ")}</span>
            ))}
          </div>
        ) : null}
      </section>

      <section className="panel">
        <h2>1. Wallet Auth</h2>
        <div className="field-grid two">
          <label>
            <span>Wallet Address</span>
            <input type="text" value={walletAddress} readOnly placeholder="Connect wallet to populate" />
          </label>
          <label>
            <span>Chain ID</span>
            <input type="text" value={chainId} readOnly placeholder="-" />
          </label>
          <label>
            <span>Privy User ID</span>
            <input type="text" value={privyUserId} readOnly placeholder="Will populate after SIWE auth" />
          </label>
          <label>
            <span>Privy Auth Status</span>
            <input type="text" value={privyStatus} readOnly />
          </label>
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn-primary"
            disabled={isConnecting || !bootstrap?.enabled}
            onClick={() => void connectWalletAndAuthenticate()}
          >
            {isConnecting
              ? "Connecting..."
              : privyRequired
              ? "Connect Wallet And Authenticate With Privy"
              : "Connect Wallet"}
          </button>
        </div>
        <p className="hint">
          This runs wallet connection and Privy SIWE authentication before enclave launch.
        </p>
        {walletError ? <div className="error-text">{walletError}</div> : null}
      </section>

      <section className="panel">
        <h2>2. Mandatory Session Configuration</h2>
        <form onSubmit={(event) => void launchSession(event)}>
          <div className="field-grid three">
            <label>
              <span>Profile Name</span>
              <input
                value={config.profile_name}
                onChange={(event) => updateField("profile_name", event.target.value)}
                maxLength={64}
                required
              />
            </label>
            <label>
              <span>Hyperliquid Network</span>
              <select
                value={config.hyperliquid_network}
                onChange={(event) => updateField("hyperliquid_network", event.target.value as FrontdoorFormState["hyperliquid_network"])}
              >
                <option value="testnet">testnet</option>
                <option value="mainnet">mainnet</option>
              </select>
            </label>
            <label>
              <span>Execution Policy</span>
              <select
                value={config.paper_live_policy}
                onChange={(event) => updateField("paper_live_policy", event.target.value as FrontdoorFormState["paper_live_policy"])}
              >
                <option value="paper_only">paper_only</option>
                <option value="paper_first">paper_first</option>
                <option value="live_allowed">live_allowed</option>
              </select>
            </label>

            <label>
              <span>Hyperliquid API Base URL (optional)</span>
              <input
                value={config.hyperliquid_api_base_url}
                onChange={(event) => updateField("hyperliquid_api_base_url", event.target.value)}
                placeholder="https://api.hyperliquid-testnet.xyz"
              />
            </label>
            <label>
              <span>Hyperliquid WS URL (optional)</span>
              <input
                value={config.hyperliquid_ws_url}
                onChange={(event) => updateField("hyperliquid_ws_url", event.target.value)}
                placeholder="wss://api.hyperliquid-testnet.xyz/ws"
              />
            </label>
            <label>
              <span>Request Timeout (ms)</span>
              <input
                type="number"
                min={1000}
                max={120000}
                value={config.request_timeout_ms}
                onChange={(event) => updateField("request_timeout_ms", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Max Retries</span>
              <input
                type="number"
                min={0}
                max={10}
                value={config.max_retries}
                onChange={(event) => updateField("max_retries", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Retry Backoff (ms)</span>
              <input
                type="number"
                min={0}
                max={30000}
                value={config.retry_backoff_ms}
                onChange={(event) => updateField("retry_backoff_ms", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Max Position (USD)</span>
              <input
                type="number"
                min={1}
                max={10000000}
                value={config.max_position_size_usd}
                onChange={(event) => updateField("max_position_size_usd", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Leverage Cap</span>
              <input
                type="number"
                min={1}
                max={20}
                value={config.leverage_cap}
                onChange={(event) => updateField("leverage_cap", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Copy Max Leverage</span>
              <input
                type="number"
                min={1}
                max={20}
                value={config.max_leverage}
                onChange={(event) => updateField("max_leverage", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Max Allocation (USD)</span>
              <input
                type="number"
                min={1}
                max={10000000}
                value={config.max_allocation_usd}
                onChange={(event) => updateField("max_allocation_usd", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Per-trade Cap (USD)</span>
              <input
                type="number"
                min={1}
                max={10000000}
                value={config.per_trade_notional_cap_usd}
                onChange={(event) => updateField("per_trade_notional_cap_usd", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Max Slippage (bps)</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={config.max_slippage_bps}
                onChange={(event) => updateField("max_slippage_bps", event.target.value)}
                required
              />
            </label>

            <label>
              <span>Symbol Allowlist (comma separated)</span>
              <input
                value={config.symbol_allowlist}
                onChange={(event) => updateField("symbol_allowlist", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Symbol Denylist (optional)</span>
              <input
                value={config.symbol_denylist}
                onChange={(event) => updateField("symbol_denylist", event.target.value)}
              />
            </label>
            <label>
              <span>Custody Mode</span>
              <select
                value={config.custody_mode}
                onChange={(event) =>
                  setConfig((previous) =>
                    syncUserWalletForCustody(
                      {
                        ...previous,
                        custody_mode: event.target.value as FrontdoorFormState["custody_mode"]
                      },
                      walletAddress
                    )
                  )
                }
              >
                <option value="operator_wallet">operator_wallet</option>
                <option value="user_wallet">user_wallet</option>
                <option value="dual_mode">dual_mode</option>
              </select>
            </label>
            <label>
              <span>Operator Wallet Address</span>
              <input
                value={config.operator_wallet_address}
                onChange={(event) => updateField("operator_wallet_address", event.target.value)}
                placeholder="0x..."
              />
            </label>
            <label>
              <span>User Wallet Address</span>
              <input
                value={config.user_wallet_address}
                onChange={(event) => updateField("user_wallet_address", event.target.value)}
                readOnly={config.custody_mode === "user_wallet" || config.custody_mode === "dual_mode"}
                placeholder="0x..."
              />
            </label>
            <label>
              <span>Vault Address (optional)</span>
              <input
                value={config.vault_address}
                onChange={(event) => updateField("vault_address", event.target.value)}
                placeholder="0x..."
              />
            </label>
            <label>
              <span>Information Sharing Scope</span>
              <select
                value={config.information_sharing_scope}
                onChange={(event) =>
                  updateField(
                    "information_sharing_scope",
                    event.target.value as FrontdoorFormState["information_sharing_scope"]
                  )
                }
              >
                <option value="signals_only">signals_only</option>
                <option value="signals_and_execution">signals_and_execution</option>
                <option value="full_audit">full_audit</option>
                <option value="none">none</option>
              </select>
            </label>
            <label>
              <span>Kill Switch Behavior</span>
              <select
                value={config.kill_switch_behavior}
                onChange={(event) =>
                  updateField(
                    "kill_switch_behavior",
                    event.target.value as FrontdoorFormState["kill_switch_behavior"]
                  )
                }
              >
                <option value="pause_agent">pause_agent</option>
                <option value="cancel_open_orders">cancel_open_orders</option>
                <option value="cancel_and_flatten">cancel_and_flatten</option>
              </select>
            </label>
            <label>
              <span>Gateway Auth Key</span>
              <input
                type="password"
                minLength={16}
                maxLength={128}
                value={config.gateway_auth_key}
                onChange={(event) => updateField("gateway_auth_key", event.target.value)}
                placeholder="16-128 chars, no spaces"
                required
              />
            </label>
            <label>
              <span>EigenCloud Auth Key (optional)</span>
              <input
                type="password"
                value={config.eigencloud_auth_key}
                onChange={(event) => updateField("eigencloud_auth_key", event.target.value)}
              />
            </label>
            <label>
              <span>Verification Backend</span>
              <select
                value={config.verification_backend}
                onChange={(event) =>
                  updateField(
                    "verification_backend",
                    event.target.value as FrontdoorFormState["verification_backend"]
                  )
                }
              >
                <option value="eigencloud_primary">eigencloud_primary</option>
                <option value="fallback_only">fallback_only</option>
              </select>
            </label>
            <label>
              <span>Verification Endpoint (optional)</span>
              <input
                value={config.verification_eigencloud_endpoint}
                onChange={(event) => updateField("verification_eigencloud_endpoint", event.target.value)}
                placeholder="https://verify-sepolia.eigencloud.xyz"
              />
            </label>
            <label>
              <span>Verification Auth Scheme</span>
              <select
                value={config.verification_eigencloud_auth_scheme}
                onChange={(event) =>
                  updateField(
                    "verification_eigencloud_auth_scheme",
                    event.target.value as FrontdoorFormState["verification_eigencloud_auth_scheme"]
                  )
                }
              >
                <option value="bearer">bearer</option>
                <option value="api_key">api_key</option>
              </select>
            </label>
            <label>
              <span>Verification Timeout (ms)</span>
              <input
                type="number"
                min={1}
                max={120000}
                value={config.verification_eigencloud_timeout_ms}
                onChange={(event) => updateField("verification_eigencloud_timeout_ms", event.target.value)}
                required
              />
            </label>
            <label>
              <span>Fallback Signing Key ID (optional)</span>
              <input
                value={config.verification_fallback_signing_key_id}
                onChange={(event) => updateField("verification_fallback_signing_key_id", event.target.value)}
              />
            </label>
            <label>
              <span>Fallback Chain Path (optional)</span>
              <input
                value={config.verification_fallback_chain_path}
                onChange={(event) => updateField("verification_fallback_chain_path", event.target.value)}
              />
            </label>

            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={config.kill_switch_enabled}
                onChange={(event) => updateField("kill_switch_enabled", event.target.checked)}
              />
              <span>Enable kill switch protections</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={config.enable_memory}
                onChange={(event) => updateField("enable_memory", event.target.checked)}
              />
              <span>Enable memory/autonomous context tools</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={config.verification_fallback_enabled}
                onChange={(event) => updateField("verification_fallback_enabled", event.target.checked)}
              />
              <span>Enable verification fallback chain</span>
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={config.verification_fallback_require_signed_receipts}
                onChange={(event) =>
                  updateField("verification_fallback_require_signed_receipts", event.target.checked)
                }
                disabled={!config.verification_fallback_enabled}
              />
              <span>Require signed fallback receipts</span>
            </label>
          </div>

          <label className="checkbox-label terms">
            <input
              type="checkbox"
              checked={config.accept_terms}
              onChange={(event) => updateField("accept_terms", event.target.checked)}
              required
            />
            <span>
              I understand this launches dedicated infrastructure and enforces the selected risk
              profile.
            </span>
          </label>

          <div className="actions">
            <button type="submit" className="btn-primary" disabled={launchBlocked}>
              {isLaunching ? "Launching..." : "Sign And Launch Enclave"}
            </button>
          </div>
        </form>
        {configError ? <div className="error-text">{configError}</div> : null}
      </section>

      {loadingPanelVisible ? (
        <section className="panel loading-panel">
          <h2>3. Enclave Provisioning</h2>
          <div className="loader-wrap">
            <div className="orbital-loader" aria-hidden="true">
              <div className="ring ring-a" />
              <div className="ring ring-b" />
              <div className="ring ring-c" />
              <span className="loader-core">TEE</span>
            </div>
          </div>
          <p className="loader-title">{loadingTitle}</p>
          <p className="loader-copy">{loadingCopy}</p>
          <div className="loader-progress-track">
            <div className="loader-progress-fill" style={{ width: `${progress}%` }} />
          </div>

          <div className="session-kv">
            {sessionSummary.wallet ? (
              <p>
                <strong>Wallet:</strong> {sessionSummary.wallet}
              </p>
            ) : null}
            {sessionSummary.session ? (
              <p>
                <strong>Session:</strong> {sessionSummary.session}
              </p>
            ) : null}
            {sessionSummary.version ? (
              <p>
                <strong>Version:</strong> v{sessionSummary.version}
              </p>
            ) : null}
            {sessionSummary.status ? (
              <p>
                <strong>Status:</strong> {sessionSummary.status}
              </p>
            ) : null}
            {sessionSummary.profile ? (
              <p>
                <strong>Profile:</strong> {sessionSummary.profile}
              </p>
            ) : null}
            {sessionSummary.appId ? (
              <p>
                <strong>Eigen App:</strong> {sessionSummary.appId}
              </p>
            ) : null}
            {sessionSummary.verifyUrl ? (
              <p>
                <strong>Verify:</strong> {sessionSummary.verifyUrl}
              </p>
            ) : null}
          </div>

          {readyActionsVisible ? (
            <div className="actions">
              <a className="btn-primary" href={readyInstanceUrl} target="_self" rel="noopener">
                Open Personal Instance
              </a>
              {readyVerifyUrl ? (
                <a className="btn-secondary" href={readyVerifyUrl} target="_blank" rel="noopener">
                  Open Eigen Verify App
                </a>
              ) : null}
            </div>
          ) : null}

          {loadingError ? <div className="error-text">{loadingError}</div> : null}
        </section>
      ) : null}
    </main>
  );

  async function authenticateWithPrivySiwe(
    currentWalletAddress: string,
    currentChainId: string,
    bootstrapConfig: BootstrapResponse | null,
    hostname: string,
    origin: string
  ) {
    const privyClient = await getPrivyClient(bootstrapConfig);
    const chainNumber = parseChainId(currentChainId);

    if (!chainNumber) {
      throw new Error("Chain ID unavailable for Privy SIWE auth.");
    }

    const existing = await privyClient.user.get().catch(() => null);
    if (existing?.user && userHasWallet(existing.user, currentWalletAddress)) {
      await hydratePrivyState(existing.user, privyClient);
      return;
    }

    if (existing?.user) {
      await privyClient.auth.logout().catch(() => null);
    }

    const walletCandidates = buildSiweWalletCandidates(currentWalletAddress, chainNumber);
    const domain = resolveSiweDomain(hostname);
    let lastError: unknown = null;

    for (const walletCandidate of walletCandidates) {
      try {
        const init = await privyClient.auth.siwe.init(walletCandidate, domain, origin);
        const signedLogin = await loginWithSiweSignatureRetries(
          privyClient,
          walletCandidate,
          init.message,
          currentWalletAddress
        );
        if (signedLogin?.user) {
          await hydratePrivyState(signedLogin.user, privyClient);
          return;
        }
      } catch (error) {
        lastError = error;
        if (!isInvalidSiweError(error)) {
          throw error;
        }
      }
    }

    if (lastError instanceof Error) {
      throw lastError;
    }

    throw new Error("Privy SIWE authentication failed.");
  }

  async function hydratePrivyState(user: PrivyUser, client: PrivyClient) {
    if (!user.id) {
      throw new Error("Privy SIWE authentication did not return a user id.");
    }

    setPrivyUserId(user.id);
    const [identityToken, accessToken] = await Promise.all([
      client.getIdentityToken().catch(() => null),
      client.getAccessToken().catch(() => null)
    ]);

    const normalizedIdentityToken = identityToken ?? "";
    const normalizedAccessToken = accessToken ?? "";
    setPrivyIdentityToken(normalizedIdentityToken);
    setPrivyAccessToken(normalizedAccessToken);

    if (!normalizedIdentityToken && !normalizedAccessToken) {
      throw new Error("Privy token retrieval failed. Please retry authentication.");
    }
  }

  async function getPrivyClient(bootstrapConfig: BootstrapResponse | null): Promise<PrivyClient> {
    if (privyClientRef.current) {
      return privyClientRef.current;
    }

    const appId = bootstrapConfig?.privy_app_id || PRIVY_APP_ID_FALLBACK;
    if (!appId) {
      throw new Error("Privy app id is not configured.");
    }

    const privyModule = await import("@privy-io/js-sdk-core");
    const Privy = privyModule.default as unknown as {
      new (args: {
        appId: string;
        clientId?: string;
        storage: unknown;
      }): PrivyClient;
    };

    const storage = new privyModule.LocalStorage();
    const client = new Privy({
      appId,
      clientId: bootstrapConfig?.privy_client_id || PRIVY_CLIENT_ID_FALLBACK || undefined,
      storage
    });

    await client.initialize();
    privyClientRef.current = client;
    return client;
  }
}

async function ensureExpectedChain(provider: EthereumProvider, chainId: string): Promise<string> {
  const expected = requiredChainIdForHost(window.location.hostname);
  if (!expected) {
    return chainId;
  }

  const current = parseChainId(chainId);
  if (current === expected) {
    return chainId;
  }

  await switchChain(provider, expected);
  const switched = String((await provider.request({ method: "eth_chainId" })) ?? "");
  if (parseChainId(switched) !== expected) {
    throw new Error(`Wallet must be connected to chain ${expected} for this gateway.`);
  }

  return switched;
}

async function switchChain(provider: EthereumProvider, chainId: number): Promise<void> {
  const hexChainId = `0x${chainId.toString(16)}`;

  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: hexChainId }]
    });
    return;
  } catch (error) {
    const code = Number((error as { code?: unknown })?.code);
    if (code !== 4902 || chainId !== 11155111) {
      throw error;
    }
  }

  await provider.request({
    method: "wallet_addEthereumChain",
    params: [
      {
        chainId: "0xaa36a7",
        chainName: "Sepolia",
        nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: ["https://rpc.sepolia.org"],
        blockExplorerUrls: ["https://sepolia.etherscan.io"]
      }
    ]
  });
}

async function signMessage(
  provider: EthereumProvider,
  message: string,
  walletAddress: string
): Promise<string> {
  const attempts = buildPersonalSignParamAttempts(message, walletAddress);
  let lastError: unknown = null;

  for (const params of attempts) {
    try {
      const signature = await provider.request({
        method: "personal_sign",
        params
      });
      if (typeof signature === "string" && signature.length) {
        return signature;
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError instanceof Error) {
    throw new Error(lastError.message);
  }
  throw new Error("Wallet signature failed.");
}

async function loginWithSiweSignatureRetries(
  privyClient: PrivyClient,
  wallet: Record<string, string | undefined>,
  message: string,
  walletAddress: string
): Promise<{ user?: PrivyUser }> {
  const provider = window.ethereum;
  if (!provider) {
    throw new Error("Wallet provider unavailable for SIWE signature.");
  }

  let lastError: unknown = null;
  for (const params of buildPersonalSignParamAttempts(message, walletAddress)) {
    try {
      const signature = await provider.request({
        method: "personal_sign",
        params
      });
      if (!signature || typeof signature !== "string") {
        continue;
      }
      return await privyClient.auth.siwe.loginWithSiwe(signature, wallet, message);
    } catch (error) {
      lastError = error;
      if (!isInvalidSiweError(error)) {
        throw error;
      }
    }
  }

  if (lastError instanceof Error) {
    throw lastError;
  }

  throw new Error("Invalid SIWE message and/or signature");
}

function buildSiweWalletCandidates(walletAddress: string, chainNumber: number) {
  const walletClientType = inferWalletClientType(window.ethereum);
  const base = {
    address: walletAddress,
    connectorType: "injected"
  };

  const candidates = [
    {
      ...base,
      chainId: `eip155:${chainNumber}`,
      walletClientType
    },
    {
      ...base,
      chainId: String(chainNumber),
      walletClientType
    },
    {
      ...base,
      chainId: `eip155:${chainNumber}`,
      connectorType: undefined,
      walletClientType: undefined
    }
  ];

  const deduped: Array<Record<string, string | undefined>> = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const key = JSON.stringify({
      chainId: candidate.chainId,
      walletClientType: candidate.walletClientType,
      connectorType: candidate.connectorType
    });

    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(candidate);
  }

  return deduped;
}

function inferWalletClientType(provider: EthereumProvider | undefined): string | undefined {
  if (!provider) {
    return undefined;
  }
  if (provider.isMetaMask) {
    return "metamask";
  }
  if (provider.isCoinbaseWallet) {
    return "coinbase_wallet";
  }
  if (provider.isBraveWallet) {
    return "brave_wallet";
  }
  return undefined;
}

function buildPersonalSignParamAttempts(message: string, address: string): string[][] {
  const hexMessage = toHexUtf8(message);
  return [
    [hexMessage, address],
    [message, address],
    [address, hexMessage],
    [address, message]
  ];
}

function resolveSiweDomain(hostname: string): string {
  const normalized = String(hostname ?? "").trim();
  if (normalized.length) {
    return normalized;
  }
  return String(window.location.host).trim();
}

function userHasWallet(user: PrivyUser, walletAddress: string): boolean {
  const target = walletAddress.toLowerCase();
  return (user.linked_accounts ?? []).some((linkedAccount) => {
    if (linkedAccount.type !== "wallet" || linkedAccount.chain_type !== "ethereum") {
      return false;
    }
    return String(linkedAccount.address ?? "").toLowerCase() === target;
  });
}

function isInvalidSiweError(error: unknown): boolean {
  const message = String((error as { message?: unknown })?.message ?? error ?? "").toLowerCase();
  return (
    message.includes("invalid siwe message") ||
    message.includes("invalid siwe") ||
    message.includes("and/or signature")
  );
}

function normalizedPrivyId(value: string): string | null {
  const normalized = value.trim();
  return normalized.length ? normalized : null;
}

function optionalToken(value: string): string | null {
  const normalized = value.trim();
  return normalized.length ? normalized : null;
}
