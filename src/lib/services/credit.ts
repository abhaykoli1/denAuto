import { eq } from "drizzle-orm";
import { db } from "@/db";
import { uniqueViolationOf } from "@/db/errors";
import { members, transactions } from "@/db/schema";
import { checkTopUp } from "@/lib/billing";
import { formatPaise } from "@/lib/money";
import { writeLog } from "./logs";

export type AddCreditResult =
  | { ok: true; balanceAfterPaise: number; memberName: string; duplicate: boolean }
  | { ok: false; code: "member_not_found" | "invalid_amount" | "too_small" | "too_large" | "balance_limit" };

export function isValidIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(value);
}

/**
 * Owner adds prepaid credit. The balance change, the ledger row and the log
 * line are one transaction. With an idempotency key a repeated request
 * (double click, network retry) is applied only once.
 */
export async function addCredit(input: {
  memberId: number;
  amountPaise: number;
  note?: string | null;
  idempotencyKey?: string | null;
  ip?: string | null;
}): Promise<AddCreditResult> {
  const run = () =>
    db.transaction(async (tx): Promise<AddCreditResult> => {
      const [member] = await tx.select().from(members).where(eq(members.id, input.memberId)).for("update");
      if (!member) return { ok: false, code: "member_not_found" };

      if (input.idempotencyKey) {
        const [applied] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(eq(transactions.idempotencyKey, input.idempotencyKey));
        if (applied) {
          return { ok: true, balanceAfterPaise: member.creditPaise, memberName: member.name, duplicate: true };
        }
      }

      const check = checkTopUp(input.amountPaise, member.creditPaise);
      if (!check.ok) return { ok: false, code: check.code };

      await tx.update(members).set({ creditPaise: check.balanceAfterPaise }).where(eq(members.id, member.id));
      await tx.insert(transactions).values({
        memberId: member.id,
        type: "topup",
        amountPaise: input.amountPaise,
        balanceAfterPaise: check.balanceAfterPaise,
        note: input.note ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
      });
      await writeLog(tx, {
        actor: "owner",
        action: "credit.added",
        memberId: member.id,
        message: `Owner added ${formatPaise(input.amountPaise)} credit to ${member.name} — balance ${formatPaise(check.balanceAfterPaise)}${input.note ? ` (${input.note})` : ""}`,
        meta: { amountPaise: input.amountPaise, balanceAfterPaise: check.balanceAfterPaise },
        ip: input.ip,
      });
      return { ok: true, balanceAfterPaise: check.balanceAfterPaise, memberName: member.name, duplicate: false };
    });

  try {
    return await run();
  } catch (error) {
    // The same key raced in through another member's lock: the unique index
    // refused the second ledger row and its whole transaction rolled back.
    if (uniqueViolationOf(error) === "transactions_idempotency_key_unique") {
      const [member] = await db.select().from(members).where(eq(members.id, input.memberId));
      if (!member) return { ok: false, code: "member_not_found" };
      return { ok: true, balanceAfterPaise: member.creditPaise, memberName: member.name, duplicate: true };
    }
    throw error;
  }
}
