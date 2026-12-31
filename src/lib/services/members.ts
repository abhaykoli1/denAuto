import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { uniqueViolationOf } from "@/db/errors";
import { members } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/security/password";
import { revokeMemberSessions, revokeOtherMemberSessions } from "@/lib/security/sessions";
import { writeLog } from "./logs";

export type RegisterResult = { ok: true; memberId: number } | { ok: false; code: "phone_taken" };

/** Creates a member. Inputs must already be validated and normalised. */
export async function registerMember(input: {
  name: string;
  phone: string;
  password: string;
  ip?: string | null;
}): Promise<RegisterResult> {
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx): Promise<RegisterResult> => {
      const [created] = await tx
        .insert(members)
        .values({ name: input.name, phone: input.phone, passwordHash })
        .returning({ id: members.id });
      await writeLog(tx, {
        actor: "member",
        action: "member.registered",
        memberId: created.id,
        message: `${input.name} (${input.phone}) registered`,
        ip: input.ip,
      });
      return { ok: true, memberId: created.id };
    });
  } catch (error) {
    if (uniqueViolationOf(error) === "members_phone_unique") return { ok: false, code: "phone_taken" };
    throw error;
  }
}

export async function findMemberByPhone(phone: string) {
  const [member] = await db
    .select({ id: members.id, name: members.name, passwordHash: members.passwordHash })
    .from(members)
    .where(eq(members.phone, phone));
  return member ?? null;
}

const TEMP_PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/**
 * Owner help for a member who forgot their password: sets a random temporary
 * password (returned once, never stored in plain text) and signs the member
 * out everywhere.
 */
export async function resetMemberPassword(
  memberId: number,
  ip?: string | null,
): Promise<{ ok: true; temporaryPassword: string; memberName: string } | { ok: false; code: "member_not_found" }> {
  const [member] = await db.select({ id: members.id, name: members.name }).from(members).where(eq(members.id, memberId));
  if (!member) return { ok: false, code: "member_not_found" };

  let temporaryPassword = "";
  for (let i = 0; i < 10; i++) temporaryPassword += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  const passwordHash = await hashPassword(temporaryPassword);

  await db.transaction(async (tx) => {
    await tx.update(members).set({ passwordHash }).where(eq(members.id, member.id));
    await writeLog(tx, {
      actor: "owner",
      action: "member.password_reset",
      memberId: member.id,
      message: `Owner reset the password for ${member.name}`,
      ip,
    });
  });
  await revokeMemberSessions(member.id);
  return { ok: true, temporaryPassword, memberName: member.name };
}

/**
 * Member changes their own password. The current password must be given
 * again, and every other device is signed out.
 */
export async function changeMemberPassword(input: {
  memberId: number;
  currentPassword: string;
  newPassword: string;
  keepSessionId: number;
  ip?: string | null;
}): Promise<{ ok: true } | { ok: false; code: "member_not_found" | "wrong_password" }> {
  const [member] = await db
    .select({ id: members.id, name: members.name, passwordHash: members.passwordHash })
    .from(members)
    .where(eq(members.id, input.memberId));
  if (!member) return { ok: false, code: "member_not_found" };
  if (!(await verifyPassword(input.currentPassword, member.passwordHash))) return { ok: false, code: "wrong_password" };

  const passwordHash = await hashPassword(input.newPassword);
  await db.transaction(async (tx) => {
    await tx.update(members).set({ passwordHash }).where(eq(members.id, member.id));
    await writeLog(tx, {
      actor: "member",
      action: "member.password_changed",
      memberId: member.id,
      message: `${member.name} changed their password`,
      ip: input.ip,
    });
  });
  await revokeOtherMemberSessions(member.id, input.keepSessionId);
  return { ok: true };
}
