import { proxyGatewayRequest } from "@/app/api/frontdoor/_shared/proxy";

export const dynamic = "force-dynamic";

export async function GET() {
  return proxyGatewayRequest("/api/frontdoor/bootstrap", undefined, "GET");
}
