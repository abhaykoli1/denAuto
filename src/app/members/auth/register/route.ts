import { MEMBER_SESSION_SECONDS, RATE_LIMITS } from "@/lib/config";
import { buildCookie, cookieContext, cookieName } from "@/lib/security/cookies";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { consumeAttempt, logRateLimited } from "@/lib/security/rate-limit";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { createAuthSession } from "@/lib/security/sessions";
import { registerMember } from "@/lib/services/members";
import { isValidPassword, normalizeName, normalizePhone } from "@/lib/validation";

export async function POST(request: Request): Promise<Response> {
  try {
    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD))) return seeOther("/members/register?e=csrf");

    const ip = clientIp(request.headers);
    const rawName = field(form, "name", 100);
    const rawPhone = field(form, "phone", 30);
    // Send the person back with what they typed (never the password).
    const back = (code: string) =>
      seeOther(
        `/members/register?e=${code}&name=${encodeURIComponent(rawName.slice(0, 60))}&phone=${encodeURIComponent(rawPhone.slice(0, 20))}`,
      );

    const name = normalizeName(rawName);
    if (!name) return back("bad_name");
    const phone = normalizePhone(rawPhone);
    if (!phone) return back("bad_phone");
    const password = field(form, "password", 200);
    if (!isValidPassword(password)) return back("bad_password");
    if (password !== field(form, "confirm", 200)) return back("password_mismatch");

    const bucket = `register:ip:${ip ?? "unknown"}`;
    const limit = await consumeAttempt(bucket, RATE_LIMITS.registrationsPerIpPerHour, 3600);
    if (!limit.allowed) {
      await logRateLimited(bucket, `Registration blocked after too many attempts (address ${ip ?? "unknown"})`, ip, 3600);
      return back("rate_limited");
    }

    const result = await registerMember({ name, phone, password, ip });
    if (!result.ok) return back("phone_taken");

    const token = await createAuthSession("member", result.memberId, MEMBER_SESSION_SECONDS);
    const context = cookieContext(request.headers);
    return seeOther("/members?ok=welcome", [
      buildCookie(cookieName("member", context), token, context, MEMBER_SESSION_SECONDS),
    ]);
  } catch (error) {
    console.error("[members] registration failed:", error);
    return seeOther("/members/register?e=server");
  }
}
