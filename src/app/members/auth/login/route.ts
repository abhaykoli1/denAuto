import { MEMBER_SESSION_SECONDS, RATE_LIMITS } from "@/lib/config";
import { buildCookie, cookieContext, cookieName } from "@/lib/security/cookies";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { burnPasswordCheck, verifyPassword } from "@/lib/security/password";
import { clearAttempts, consumeAttempt, logRateLimited } from "@/lib/security/rate-limit";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { createAuthSession } from "@/lib/security/sessions";
import { logEvent } from "@/lib/services/logs";
import { findMemberByPhone } from "@/lib/services/members";
import { normalizePhone } from "@/lib/validation";

export async function POST(request: Request): Promise<Response> {
  try {
    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD))) return seeOther("/members/login?e=csrf");

    const ip = clientIp(request.headers);
    const phone = normalizePhone(field(form, "phone", 30));
    const password = field(form, "password", 200);
    if (!phone || !password) return seeOther("/members/login?e=invalid");

    // Throttle before checking the password: per account and per address.
    const accountBucket = `login:member:${phone}`;
    const ipBucket = `login:ip:${ip ?? "unknown"}`;
    const { windowSeconds } = RATE_LIMITS;
    const [byAccount, byIp] = [
      await consumeAttempt(accountBucket, RATE_LIMITS.perAccount, windowSeconds),
      await consumeAttempt(ipBucket, RATE_LIMITS.perIp, windowSeconds),
    ];
    if (!byAccount.allowed || !byIp.allowed) {
      await logRateLimited(
        byAccount.allowed ? ipBucket : accountBucket,
        `Member login blocked after too many attempts (${byAccount.allowed ? `address ${ip ?? "unknown"}` : phone})`,
        ip,
        windowSeconds,
      );
      return seeOther("/members/login?e=rate_limited");
    }

    const member = await findMemberByPhone(phone);
    let passwordOk = false;
    if (member) passwordOk = await verifyPassword(password, member.passwordHash);
    else await burnPasswordCheck(password);

    if (!member || !passwordOk) {
      await logEvent({
        actor: "system",
        action: "member.login_failed",
        memberId: member?.id ?? null,
        message: `Failed member login for ${phone}`,
        ip,
      });
      return seeOther("/members/login?e=invalid");
    }

    await clearAttempts(accountBucket);
    // A fresh random session on every login (no session fixation).
    const token = await createAuthSession("member", member.id, MEMBER_SESSION_SECONDS);
    await logEvent({ actor: "member", action: "member.login", memberId: member.id, message: `${member.name} logged in`, ip });

    const context = cookieContext(request.headers);
    return seeOther("/members", [buildCookie(cookieName("member", context), token, context, MEMBER_SESSION_SECONDS)]);
  } catch (error) {
    console.error("[members] login failed:", error);
    return seeOther("/members/login?e=server");
  }
}
