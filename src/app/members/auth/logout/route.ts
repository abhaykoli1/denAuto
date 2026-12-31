import { getMemberAuth } from "@/lib/security/auth";
import { cookieContext, cookieName, expireCookie } from "@/lib/security/cookies";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { revokeAuthSession } from "@/lib/security/sessions";
import { logEvent } from "@/lib/services/logs";

export async function POST(request: Request): Promise<Response> {
  const context = cookieContext(request.headers);
  const clearCookie = expireCookie(cookieName("member", context), context);
  try {
    const auth = await getMemberAuth();
    if (!auth) return seeOther("/members/login", clearCookie);

    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD), auth.csrfBinding)) return seeOther("/members?e=csrf");

    // Deleting the row ends the session on the server, not just in this browser.
    await revokeAuthSession(auth.sessionId);
    await logEvent({
      actor: "member",
      action: "member.logout",
      memberId: auth.member.id,
      message: `${auth.member.name} logged out`,
      ip: clientIp(request.headers),
    });
    return seeOther("/members/login?ok=logged_out", clearCookie);
  } catch (error) {
    console.error("[members] logout failed:", error);
    return seeOther("/members?e=server");
  }
}
