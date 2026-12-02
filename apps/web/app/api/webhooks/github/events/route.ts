import { proxyHeadlessApiRequest } from "@/lib/headless-api-proxy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Some installed GitHub Apps still deliver to the historical `/events` URL. Keep that public
// endpoint working while the canonical API continues to own signature verification and routing.
export async function POST(request: Request) {
  return proxyHeadlessApiRequest(request, ["webhooks", "github"], { basePath: "" });
}
