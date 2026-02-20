import { proxyGatewayRequest } from "@/app/api/frontdoor/_shared/proxy";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return proxyGatewayRequest("/api/frontdoor/challenge", request, "POST");
}
