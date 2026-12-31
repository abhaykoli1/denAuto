"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/Icon";
import { Notice } from "@/components/Notice";
import { LIMITS } from "@/lib/billing";
import { formatPaise, formatPaiseShort, parseRupeesToPaise } from "@/lib/money";
import { newRequestId, ownerApi } from "./api";

interface MemberSummary {
  id: number;
  name: string;
  phone: string;
  creditPaise: number;
}

type Mode = "credit" | "password";
type Done = { kind: "credit"; amountPaise: number; balancePaise: number } | { kind: "password"; password: string };

const QUICK_AMOUNTS = [100, 200, 500, 1000];

/** "Add credit" and "reset password" for one member, in a dialog. */
export function MemberActions({ member, csrf }: { member: MemberSummary; csrf: string }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("credit");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  function open(next: Mode) {
    setMode(next);
    setAmount("");
    setNote("");
    setError(null);
    setDone(null);
    setBusy(false);
    // One id per dialog: pressing "Add" twice, or retrying after a network
    // error, can never add the credit twice.
    setRequestId(newRequestId());
    setIsOpen(true);
    dialogRef.current?.showModal();
  }

  function close() {
    dialogRef.current?.close();
  }

  const amountPaise = parseRupeesToPaise(amount);
  const amountValid =
    amountPaise !== null && amountPaise >= LIMITS.minTopUpPaise && amountPaise <= LIMITS.maxTopUpPaise;

  async function submitCredit(event: FormEvent) {
    event.preventDefault();
    if (!amountValid || amountPaise === null || busy) return;
    setBusy(true);
    setError(null);
    const result = await ownerApi<{ balanceAfterPaise: number }>("/api/owner/credit", {
      method: "POST",
      csrf,
      body: { memberId: member.id, amountRupees: amount, note, requestId },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone({ kind: "credit", amountPaise, balancePaise: result.data.balanceAfterPaise });
    router.refresh();
  }

  async function resetPassword() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await ownerApi<{ temporaryPassword: string }>("/api/owner/reset-password", {
      method: "POST",
      csrf,
      body: { memberId: member.id },
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone({ kind: "password", password: result.data.temporaryPassword });
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <button type="button" className="btn btn-felt btn-sm" onClick={() => open("credit")}>
          <Icon name="plus" className="h-4 w-4" />
          Add credit
        </button>
        <button
          type="button"
          className="btn btn-outline-light btn-sm px-2.5"
          onClick={() => open("password")}
          aria-label={`Reset password for ${member.name}`}
          title="Reset password"
        >
          <Icon name="key" className="h-4 w-4" />
          <span className="hidden lg:inline">Reset password</span>
        </button>
      </div>

      <dialog
        ref={dialogRef}
        className="sheet"
        aria-labelledby={`member-dialog-title-${member.id}`}
        onClose={() => setIsOpen(false)}
        onClick={(event) => {
          if (event.target === dialogRef.current) close();
        }}
      >
        {isOpen && (
          <div className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id={`member-dialog-title-${member.id}`}
                  className="font-display text-2xl font-semibold tracking-tight"
                >
                  {mode === "credit" ? "Add credit" : "Reset password"}
                </h2>
                <p className="mt-0.5 truncate text-sm text-ink-soft">
                  {member.name} · {member.phone}
                </p>
              </div>
              <button type="button" className="btn btn-outline-light btn-sm px-2.5" onClick={close} aria-label="Close">
                <Icon name="x" className="h-4 w-4" />
              </button>
            </div>

            {done?.kind === "credit" && (
              <div className="mt-5 space-y-4">
                <Notice tone="success" theme="light">
                  {formatPaise(done.amountPaise)} added. {member.name}&apos;s balance is now{" "}
                  <strong>{formatPaise(done.balancePaise)}</strong>.
                </Notice>
                <button type="button" className="btn btn-felt w-full" onClick={close}>
                  Done
                </button>
              </div>
            )}

            {done?.kind === "password" && (
              <div className="mt-5 space-y-4">
                <p className="text-sm text-ink-soft">
                  Give {member.name} this temporary password. It is shown only once, and they have been signed out on
                  all devices. They can choose their own password under Account after logging in.
                </p>
                <p className="digits select-all rounded-xl border border-paper-line bg-paper-sunk px-4 py-4 text-center text-2xl font-semibold tracking-normal">
                  {done.password}
                </p>
                <button type="button" className="btn btn-felt w-full" onClick={close}>
                  Done
                </button>
              </div>
            )}

            {!done && mode === "credit" && (
              <form onSubmit={submitCredit} className="mt-5 space-y-4" noValidate>
                <p className="text-sm text-ink-soft">
                  Current balance <strong className="text-ink">{formatPaise(member.creditPaise)}</strong>. Take the
                  payment first, then add the credit.
                </p>
                <div>
                  <label htmlFor={`credit-amount-${member.id}`} className="label-light">
                    Amount in rupees
                  </label>
                  <input
                    id={`credit-amount-${member.id}`}
                    className="field-light"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="500"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    aria-invalid={amount !== "" && !amountValid}
                  />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {QUICK_AMOUNTS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        className="btn btn-outline-light btn-sm"
                        onClick={() => setAmount(String(value))}
                      >
                        {formatPaiseShort(value * 100)}
                      </button>
                    ))}
                  </div>
                  {amount !== "" && !amountValid && (
                    <p className="mt-2 text-sm text-cue-700">
                      Enter an amount between {formatPaise(LIMITS.minTopUpPaise)} and{" "}
                      {formatPaise(LIMITS.maxTopUpPaise)}, for example 500 or 250.50.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor={`credit-note-${member.id}`} className="label-light">
                    Note <span className="font-normal text-ink-soft">(optional)</span>
                  </label>
                  <input
                    id={`credit-note-${member.id}`}
                    className="field-light"
                    maxLength={120}
                    placeholder="Cash, UPI reference…"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
                {error && (
                  <Notice tone="error" theme="light">
                    {error}
                  </Notice>
                )}
                <div className="flex gap-2">
                  <button type="button" className="btn btn-outline-light" onClick={close}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-felt flex-1" disabled={!amountValid || busy}>
                    {busy
                      ? "Adding…"
                      : amountValid && amountPaise !== null
                        ? `Add ${formatPaise(amountPaise)}`
                        : "Add credit"}
                  </button>
                </div>
              </form>
            )}

            {!done && mode === "password" && (
              <div className="mt-5 space-y-4">
                <p className="text-sm text-ink-soft">
                  For a member who forgot their password. A new temporary password is created and shown to you once;
                  their old password stops working and they are signed out everywhere. Their credit is not affected.
                </p>
                {error && (
                  <Notice tone="error" theme="light">
                    {error}
                  </Notice>
                )}
                <div className="flex gap-2">
                  <button type="button" className="btn btn-outline-light" onClick={close}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-felt flex-1" disabled={busy} onClick={resetPassword}>
                    {busy ? "Creating…" : "Create temporary password"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
