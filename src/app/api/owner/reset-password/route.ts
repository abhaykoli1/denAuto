import { badRequest, guardOwnerApi, serverError } from "@/lib/security/owner-api";
import { clientIp, json, readJson } from "@/lib/security/request";
import { resetMemberPassword } from "@/lib/services/members";
import { parseId } from "@/lib/validation";

/**
 * Owner gives a member a temporary password (for members who forgot theirs).
 * The password is returned once and stored only as a hash.
 */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(request);
    const memberId = body ? parseId(body.memberId) : null;
    if (!memberId) return badRequest("That member no longer exists.", "member_not_found");

    const result = await resetMemberPassword(memberId, clientIp(request.headers));
    if (!result.ok) return badRequest("That member no longer exists.", "member_not_found");
    return json({ ok: true, temporaryPassword: result.temporaryPassword });
  } catch (error) {
    return serverError("reset password", error);
  }
}
