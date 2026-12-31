import { getMemberAuth } from "@/lib/security/auth";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { stopGameForMember } from "@/lib/services/games";
import { parseId } from "@/lib/validation";

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await getMemberAuth();
    if (!auth) return seeOther("/members/login");

    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD), auth.csrfBinding)) return seeOther("/members?e=csrf");

    // The hint only helps a double tap find its bill; ownership is checked in the service.
    const hint = parseId(field(form, "sessionId", 12));
    const result = await stopGameForMember(auth.member.id, hint, clientIp(request.headers));
    if (result.status === "no_game") return seeOther("/members?e=no_game");

    // Stopped now, or already stopped by an earlier tap / the auto-stop: either way show the one bill.
    return seeOther(`/members/bills/${result.sessionId}${result.status === "stopped" ? "?stopped=1" : ""}`);
  } catch (error) {
    console.error("[members] stop game failed:", error);
    return seeOther("/members?e=server");
  }
}
