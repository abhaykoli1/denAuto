import { LIMITS } from "@/lib/billing";
import { formatPaiseShort, parseRupeesToPaise } from "@/lib/money";
import { badRequest, guardOwnerApi, serverError } from "@/lib/security/owner-api";
import { clientIp, json, readJson } from "@/lib/security/request";
import { updateSettings, type ClubSettings } from "@/lib/services/settings";

/** Owner changes the hourly rate and/or the minimum balance needed to start. */
export async function PUT(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(request);
    if (!body) return badRequest("The request could not be read.");

    const patch: Partial<ClubSettings> = {};
    if (body.hourlyRateRupees !== undefined) {
      const paise = typeof body.hourlyRateRupees === "string" ? parseRupeesToPaise(body.hourlyRateRupees) : null;
      if (paise === null) return badRequest("Enter the hourly rate in rupees, for example 200.", "invalid_rate");
      patch.hourlyRatePaise = paise;
    }
    if (body.minBalanceRupees !== undefined) {
      const paise = typeof body.minBalanceRupees === "string" ? parseRupeesToPaise(body.minBalanceRupees) : null;
      if (paise === null) return badRequest("Enter the minimum balance in rupees, for example 50.", "invalid_min_balance");
      patch.minBalancePaise = paise;
    }

    const result = await updateSettings(patch, clientIp(request.headers));
    if (!result.ok) {
      return badRequest(
        result.code === "invalid_rate"
          ? `The hourly rate must be between ${formatPaiseShort(LIMITS.minHourlyRatePaise)} and ${formatPaiseShort(LIMITS.maxHourlyRatePaise)}.`
          : `The minimum balance must be between ₹0 and ${formatPaiseShort(LIMITS.maxMinBalancePaise)}.`,
        result.code,
      );
    }
    return json({ ok: true, settings: result.settings, changed: result.changed });
  } catch (error) {
    return serverError("update settings", error);
  }
}
