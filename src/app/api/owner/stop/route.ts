import { badRequest, guardOwnerApi, serverError } from "@/lib/security/owner-api";
import { clientIp, json, readJson } from "@/lib/security/request";
import { settleGame } from "@/lib/services/games";
import { parseId } from "@/lib/validation";

/** Owner stops a running game. It is billed exactly like a member's own stop. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(request);
    const sessionId = body ? parseId(body.sessionId) : null;
    if (!sessionId) return badRequest("That game could not be found.", "not_found");

    const result = await settleGame(sessionId, { by: "owner" }, clientIp(request.headers));
    if (result.status === "not_found") return badRequest("That game could not be found.", "not_found");
    if (result.status === "settled") {
      return json({
        ok: true,
        alreadyStopped: false,
        billedMinutes: result.bill.billedMinutes,
        amountPaise: result.bill.amountPaise,
      });
    }
    // Already ended (by the member or the auto-stop) a moment ago: nothing more was charged.
    return json({ ok: true, alreadyStopped: true });
  } catch (error) {
    return serverError("stop game", error);
  }
}
