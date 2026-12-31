import { badRequest, guardOwnerApi, serverError } from "@/lib/security/owner-api";
import { clientIp, json, readJson } from "@/lib/security/request";
import { createTable, updateTable, type TableChangeResult } from "@/lib/services/settings";
import { parseId } from "@/lib/validation";

const MESSAGES = {
  invalid_name: "Give the table a name of 1 to 30 characters.",
  name_taken: "Another table already has that name.",
  not_found: "That table no longer exists.",
  table_in_use: "A game is running on that table. Stop it first, then take the table out of service.",
  too_many_tables: "The club already has the maximum number of tables.",
} as const;

function respond(result: TableChangeResult): Response {
  if (!result.ok) return badRequest(MESSAGES[result.code], result.code);
  return json({ ok: true, id: result.id });
}

/** Add a table. */
export async function POST(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(request);
    if (!body) return badRequest("The request could not be read.");
    return respond(await createTable(body.name, clientIp(request.headers)));
  } catch (error) {
    return serverError("create table", error);
  }
}

/** Rename a table or open / close it for play. */
export async function PATCH(request: Request): Promise<Response> {
  const guard = await guardOwnerApi(request, { mutation: true });
  if (!guard.ok) return guard.response;
  try {
    const body = await readJson(request);
    const id = body ? parseId(body.id) : null;
    if (!body || !id) return badRequest(MESSAGES.not_found, "not_found");
    return respond(
      await updateTable(
        id,
        { name: body.name, isActive: typeof body.isActive === "boolean" ? body.isActive : undefined },
        clientIp(request.headers),
      ),
    );
  } catch (error) {
    return serverError("update table", error);
  }
}
