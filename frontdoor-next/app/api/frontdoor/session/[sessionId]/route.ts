import { proxyGatewayRequest } from "@/app/api/frontdoor/_shared/proxy";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: { sessionId: string } }
) {
  return proxyGatewayRequest(
    `/api/frontdoor/session/${encodeURIComponent(context.params.sessionId)}`,
    undefined,
    "GET"
  );
}
