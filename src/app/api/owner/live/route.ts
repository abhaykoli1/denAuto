import { guardOwnerApi, serverError } from "@/lib/security/owner-api";
import { json } from "@/lib/security/request";
import { getLiveSnapshot } from "@/lib/services/reports";

export const dynamic = "force-dynamic";

/** Live tables, today's numbers and current settings — polled by the dashboard. */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: false });
  if (!guard.ok) return guard.response;
  try {
    return json(await getLiveSnapshot());
  } catch (error) {
    return serverError("live", error);
  }
}
