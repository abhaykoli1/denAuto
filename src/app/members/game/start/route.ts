import { getMemberAuth } from "@/lib/security/auth";
import { CSRF_FIELD, verifyCsrf } from "@/lib/security/csrf";
import { clientIp, field, readForm, seeOther } from "@/lib/security/request";
import { startGame } from "@/lib/services/games";
import { parseId } from "@/lib/validation";

export async function POST(request: Request): Promise<Response> {
  try {
    const auth = await getMemberAuth();
    if (!auth) return seeOther("/members/login");

    const form = await readForm(request);
    if (!form || !verifyCsrf(request, field(form, CSRF_FIELD), auth.csrfBinding)) return seeOther("/members?e=csrf");

    const tableId = parseId(field(form, "tableId", 12));
    if (!tableId) return seeOther("/members?e=table_unavailable");

    const result = await startGame({ memberId: auth.member.id, tableId, ip: clientIp(request.headers) });
    return seeOther(result.ok ? "/members" : `/members?e=${result.code}`);
  } catch (error) {
    console.error("[members] start game failed:", error);
    return seeOther("/members?e=server");
  }
}
