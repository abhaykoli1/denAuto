import { safeEqual } from "@/lib/security/password";
import { json } from "@/lib/security/request";
import { sweepExpiredGames } from "@/lib/services/games";

export const dynamic = "force-dynamic";

/**
 * Optional: lets an external scheduler trigger the auto-stop sweep on hosts
 * without a long-running server process. Disabled unless CRON_SECRET is set.
 *
 *   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://club.example/api/cron/sweep
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return json({ error: "not_found" }, 404);

  const provided = request.headers.get("authorization") ?? "";
  if (!safeEqual(provided, `Bearer ${secret}`)) return json({ error: "unauthorized" }, 401);

  try {
    return json({ ok: true, stopped: await sweepExpiredGames() });
  } catch (error) {
    console.error("[cron] sweep failed:", error);
    return json({ error: "server" }, 500);
  }
}
