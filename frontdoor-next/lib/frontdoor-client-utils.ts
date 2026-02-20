export async function fetchJson<T>(
  url: string,
  options?: Omit<RequestInit, "body"> & { body?: unknown }
): Promise<T> {
  const init: RequestInit = {
    method: options?.method ?? "GET",
    headers: {
      ...(options?.headers ?? {})
    }
  };

  if (options?.body !== undefined) {
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(url, init);
  const raw = await response.text();
  const payload = raw ? parseJson(raw) : null;

  if (!response.ok) {
    const payloadRecord =
      payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
    const detail =
      payloadRecord?.error ||
      payloadRecord?.message ||
      payloadRecord?.detail ||
      raw ||
      `${response.status} ${response.statusText}`;
    throw new Error(String(detail));
  }

  return payload as T;
}

export function parseChainId(value: string | null | undefined): number | null {
  const chainValue = String(value ?? "").trim();
  if (!chainValue) {
    return null;
  }

  if (chainValue.startsWith("0x")) {
    const parsedHex = Number.parseInt(chainValue, 16);
    return Number.isFinite(parsedHex) ? parsedHex : null;
  }

  const parsedNumber = Number.parseInt(chainValue, 10);
  return Number.isFinite(parsedNumber) ? parsedNumber : null;
}

export function sanitizeRedirectUrl(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  try {
    const url = new URL(String(value));
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function requiredChainIdForHost(hostname: string): number | null {
  const host = hostname.toLowerCase();
  if (host.includes("verify-sepolia")) {
    return 11155111;
  }
  return null;
}

export function toHexUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  return `0x${Array.from(bytes)
    .map((valueByte) => valueByte.toString(16).padStart(2, "0"))
    .join("")}`;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}
