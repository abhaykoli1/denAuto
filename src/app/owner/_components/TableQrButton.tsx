"use client";

import QRCode from "qrcode";
import { useState } from "react";
import { Notice } from "@/components/Notice";

/**
 * Owner prints this table's QR and sticks it by the table/PS station.
 * A member scans it → logs in → takes the next slot on the running game
 * (or starts the timing as slot 1 when the table is free).
 */
export function TableQrButton({
  tableId,
  tableName,
  gameName,
}: {
  tableId: number;
  tableName: string;
  gameName: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function show() {
    setOpen(true);
    setError(null);
    if (qrUrl || busy) return;
    setBusy(true);
    try {
      const link = `${window.location.origin}/members/join?table=${tableId}`;
      setQrUrl(await QRCode.toDataURL(link, { width: 720, margin: 2, color: { dark: "#000000", light: "#ffffff" } }));
    } catch {
      setError("QR nahi ban paya. Dobara try karo.");
    }
    setBusy(false);
  }

  function printQr() {
    if (!qrUrl) return;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(
      `<!doctype html><html><head><title>${tableName} QR</title><style>body{font-family:sans-serif;text-align:center;padding:40px}img{width:340px;max-width:82vw}h1{font-size:30px;margin:18px 0 4px}p{color:#555;font-size:15px}</style></head><body><img src="${qrUrl}" alt="QR code" /><h1>${tableName}</h1><p>${gameName ?? ""} — scan karke slot lo, game shuru!</p><script>window.onload=function(){window.print()}</` +
        `script></body></html>`,
    );
    w.document.close();
  }

  return (
    <>
      <button type="button" className="btn btn-outline-light btn-sm" onClick={() => void show()} aria-label={`QR code for ${tableName}`}>
        QR
      </button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`QR code for ${tableName}`}
          onClick={() => setOpen(false)}
        >
          <div className="card-light w-full max-w-sm p-5 text-center" onClick={(e) => e.stopPropagation()}>
            <p className="font-display text-xl font-semibold">{tableName}</p>
            <p className="text-sm text-ink-soft">
              {gameName ?? "No game assigned"} — is QR ko table ke paas chipkao. Member scan karega to slot banega.
            </p>
            {busy && <p className="py-10 text-sm text-ink-soft">QR ban raha hai…</p>}
            {error && (
              <Notice tone="error" theme="light" className="mt-3">
                {error}
              </Notice>
            )}
            {qrUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qrUrl} alt={`Join ${tableName} QR code`} className="mx-auto mt-4 w-60 rounded-xl bg-white p-2" />
            )}
            <p className="mt-3 text-xs leading-relaxed text-ink-soft">
              Pehla scanner game start karega (slot 1, timing + light on). Baaki members scan karke agle slots lenge — max
              game ke players tak.
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn btn-felt btn-sm flex-1" onClick={printQr} disabled={!qrUrl}>
                Print
              </button>
              <a
                className="btn btn-outline-light btn-sm flex-1"
                href={qrUrl ?? "#"}
                download={`rowdys-den-${tableName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-qr.png`}
              >
                Download
              </a>
              <button type="button" className="btn btn-outline-light btn-sm" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
