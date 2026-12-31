import { OWNER_SESSION_SECONDS, RATE_LIMITS } from "@/lib/config";
import { buildCookie, cookieContext, cookieName } from "@/lib/security/cookies";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { verifyOwnerCredentials } from "@/lib/security/password";
import { clearAttempts, consumeAttempt, logRateLimited } from "@/lib/security/rate-limit";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { createAuthSession } from "@/lib/security/sessions";
import { logEvent } from "@/lib/services/logs";

/** Total owner-login attempts allowed per window from all addresses together. */
const GLOBAL_OWNER_ATTEMPTS = 20;

export async function POST(request: Request): Promise<Response> {
  try {
    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD))) return seeOther("/owner/login?e=csrf");

    const ip = clientIp(request.headers);
    const username = field(form, "username", 80).trim();
    const password = field(form, "password", 200);
    if (!username || !password) return seeOther("/owner/login?e=invalid");

    const ipBucket = `login:owner:ip:${ip ?? "unknown"}`;
    const globalBucket = "login:owner";
    const { windowSeconds } = RATE_LIMITS;
    const [byIp, overall] = [
      await consumeAttempt(ipBucket, RATE_LIMITS.perAccount, windowSeconds),
      await consumeAttempt(globalBucket, GLOBAL_OWNER_ATTEMPTS, windowSeconds),
    ];
    if (!byIp.allowed || !overall.allowed) {
      await logRateLimited(
        byIp.allowed ? globalBucket : ipBucket,
        `Owner login blocked after too many attempts (address ${ip ?? "unknown"})`,
        ip,
        windowSeconds,
      );
      return seeOther("/owner/login?e=rate_limited");
    }

    const check = await verifyOwnerCredentials(username, password);
    if (check === "not_configured") return seeOther("/owner/login?e=not_configured");
    if (check !== "ok") {
      await logEvent({ actor: "system", action: "owner.login_failed", message: "Failed owner login", ip });
      return seeOther("/owner/login?e=invalid");
    }

    await clearAttempts(ipBucket);
    const token = await createAuthSession("owner", null, OWNER_SESSION_SECONDS);
    await logEvent({ actor: "owner", action: "owner.login", message: "Owner logged in", ip });

    const context = cookieContext(request.headers);
    return seeOther("/owner", [buildCookie(cookieName("owner", context), token, context, OWNER_SESSION_SECONDS)]);
  } catch (error) {
    console.error("[owner] login failed:", error);
    return seeOther("/owner/login?e=server");
  }
}
