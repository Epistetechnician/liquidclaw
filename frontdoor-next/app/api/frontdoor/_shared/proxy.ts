import { NextResponse } from "next/server";

const INTERNAL_HEADER_ALLOWLIST = ["content-type", "authorization"];

export function gatewayBaseUrl(): string {
  const raw = process.env.LIQUIDCLAW_GATEWAY_BASE_URL;
  if (!raw) {
    throw new Error("LIQUIDCLAW_GATEWAY_BASE_URL is not configured");
  }
  return raw.replace(/\/$/, "");
}

export async function proxyGatewayRequest(
  path: string,
  request?: Request,
  method: "GET" | "POST" = "GET"
): Promise<NextResponse> {
  let upstreamResponse: Response;

  try {
    const url = `${gatewayBaseUrl()}${path}`;
    const headers = new Headers();

    for (const header of INTERNAL_HEADER_ALLOWLIST) {
      if (request) {
        const value = request.headers.get(header);
        if (value) {
          headers.set(header, value);
        }
      }
    }

    let body: BodyInit | undefined;
    if (request && method !== "GET") {
      body = await request.text();
    }

    upstreamResponse = await fetch(url, {
      method,
      headers,
      body,
      cache: "no-store"
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Gateway proxy request failed"
      },
      { status: 502 }
    );
  }

  const responseBody = await upstreamResponse.text();
  const contentType = upstreamResponse.headers.get("content-type") ?? "application/json";

  return new NextResponse(responseBody, {
    status: upstreamResponse.status,
    headers: {
      "content-type": contentType,
      "cache-control": "no-store"
    }
  });
}
