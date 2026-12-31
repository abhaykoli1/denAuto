import { LIMITS } from "@/lib/billing";
import { formatPaise, parseRupeesToPaise } from "@/lib/money";
import { badRequest, guardOwnerApi, serverError } from "@/lib/security/owner-api";
import { clientIp, json, readJson } from "@/lib/security/request";
import { addCredit, isValidIdempotencyKey } from "@/lib/services/credit";
import { cleanNote, parseId } from "@/lib/validation";

const MESSAGES = {
  member_not_found: "That member no longer exists.",
  invalid_amount: "Enter an amount in rupees, for example 500 or 250.50.",
  too_small: `The smallest top-up is ${formatPaise(LIMITS.minTopUpPaise)}.`,
  too_large: `The largest single top-up is ${formatPaise(LIMITS.maxTopUpPaise)}.`,
  balance_limit: `A member can hold at most ${formatPaise(LIMITS.maxBalancePaise)} of credit.`,
} as const;

/** Owner adds prepaid credit to a member. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(request);
    if (!body) return badRequest("The request could not be read.");

    const memberId = parseId(body.memberId);
    if (!memberId) return badRequest(MESSAGES.member_not_found, "member_not_found");
    // Rupees arrive as text and are converted to integer paise without floating point.
    const amountPaise = typeof body.amountRupees === "string" ? parseRupeesToPaise(body.amountRupees) : null;
    if (amountPaise === null) return badRequest(MESSAGES.invalid_amount, "invalid_amount");

    const result = await addCredit({
      memberId,
      amountPaise,
      note: cleanNote(body.note),
      idempotencyKey: isValidIdempotencyKey(body.requestId) ? body.requestId : null,
      ip: clientIp(request.headers),
    });
    if (!result.ok) return badRequest(MESSAGES[result.code], result.code);
    return json({ ok: true, balanceAfterPaise: result.balanceAfterPaise, duplicate: result.duplicate });
  } catch (error) {
    return serverError("add credit", error);
  }
}
