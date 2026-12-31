import { getOwnerAuth } from "@/lib/security/auth";
import { cookieContext, cookieName, expireCookie } from "@/lib/security/cookies";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { revokeAuthSession } from "@/lib/security/sessions";
import { logEvent } from "@/lib/services/logs";

export async function POST(request: Request): Promise<Response> {
  const context = cookieContext(request.headers);
  const clearCookie = expireCookie(cookieName("owner", context), context);
  try {
    const auth = await getOwnerAuth();
    if (!auth) return seeOther("/owner/login", clearCookie);

    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD), auth.csrfBinding)) return seeOther("/owner");

    await revokeAuthSession(auth.sessionId);
    await logEvent({ actor: "owner", action: "owner.logout", message: "Owner logged out", ip: clientIp(request.headers) });
    return seeOther("/owner/login?ok=logged_out", clearCookie);
  } catch (error) {
    console.error("[owner] logout failed:", error);
    return seeOther("/owner");
  }
}
