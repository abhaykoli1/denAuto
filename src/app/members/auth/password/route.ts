import { RATE_LIMITS } from "@/lib/config";
import { getMemberAuth } from "@/lib/security/auth";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { clearAttempts, consumeAttempt, logRateLimited } from "@/lib/security/rate-limit";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { changeMemberPassword } from "@/lib/services/members";
import { isValidPassword } from "@/lib/validation";

/** Member changes their own password. */
export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await getMemberAuth();
    if (!auth) return seeOther("/members/login");

    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD), auth.csrfBinding)) {
      return seeOther("/members/account?e=csrf");
    }

    const currentPassword = field(form, "current", 200);
    const newPassword = field(form, "password", 200);
    if (!isValidPassword(newPassword)) return seeOther("/members/account?e=bad_password");
    if (newPassword !== field(form, "confirm", 200)) return seeOther("/members/account?e=password_mismatch");

    // A stolen session must not be able to guess the current password without limit.
    const ip = clientIp(request.headers);
    const bucket = `password:member:${auth.member.id}`;
    const limit = await consumeAttempt(bucket, RATE_LIMITS.perAccount, RATE_LIMITS.windowSeconds);
    if (!limit.allowed) {
      await logRateLimited(
        bucket,
        `Password change blocked after too many attempts (${auth.member.name})`,
        ip,
        RATE_LIMITS.windowSeconds,
      );
      return seeOther("/members/account?e=rate_limited");
    }

    const result = await changeMemberPassword({
      memberId: auth.member.id,
      currentPassword,
      newPassword,
      keepSessionId: auth.sessionId,
      ip,
    });
    if (!result.ok) return seeOther(`/members/account?e=${result.code === "wrong_password" ? "wrong_password" : "server"}`);

    await clearAttempts(bucket);
    return seeOther("/members/account?ok=password_changed");
  } catch (error) {
    console.error("[members] password change failed:", error);
    return seeOther("/members/account?e=server");
  }
}
