"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, X } from "lucide-react";

import {
  EXPORT_BLOCKED_EVENT,
  type ExportBlockedDetail,
} from "@/lib/export-notice";

// Loaded only when needed: this component sits in the layout of every page.
const ExportAuthPanel = dynamic(
  () => import("./auth/ExportAuthPanel").then((module) => module.ExportAuthPanel),
  { loading: () => <p className="py-6 text-center text-sm text-slate-500">Loading…</p> },
);

// A window over the page. Nothing navigates, so unsaved edits stay as they are.
export function ExportBlockedNotice() {
  const [detail, setDetail] = useState<ExportBlockedDetail | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const show = (event: Event) => {
      setSignedIn(false);
      setDetail((event as CustomEvent<ExportBlockedDetail>).detail);
    };
    window.addEventListener(EXPORT_BLOCKED_EVENT, show);
    return () => window.removeEventListener(EXPORT_BLOCKED_EVENT, show);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (detail && dialog && !dialog.open) dialog.showModal();
  }, [detail]);

  const handleSignedIn = useCallback(() => {
    setSignedIn(true);
    // The export status and the header both reload when the window gets focus.
    window.dispatchEvent(new Event("focus"));
  }, []);

  if (!detail) return null;

  const close = () => dialogRef.current?.close();

  return (
    <dialog
      ref={dialogRef}
      // The explicit role lets the editor ignore its shortcuts while this is open.
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-window-title"
      onClose={() => setDetail(null)}
      className="m-auto max-h-[92dvh] w-[calc(100%-24px)] max-w-[470px] overflow-y-auto rounded-[26px] border border-slate-200 bg-white p-0 text-left shadow-2xl backdrop:bg-slate-950/55"
    >
      <div className="p-5 sm:p-7">
        <div className="flex items-start gap-3">
          <h2
            id="export-window-title"
            className="display-font min-w-0 flex-1 text-xl font-bold tracking-[-0.02em] text-slate-950"
          >
            {signedIn ? "You are signed in" : "Export not available yet"}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="-mr-2 -mt-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-500 outline-none hover:bg-slate-100 focus-visible:ring-4 focus-visible:ring-violet-200"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        {signedIn ? (
          <>
            <p
              role="status"
              className="mt-3 flex items-start gap-3 rounded-[14px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm font-medium leading-6 text-emerald-800"
            >
              <CheckCircle2 aria-hidden="true" className="mt-0.5 shrink-0" size={18} />
              Your work is still here. Close this window and press Export again.
            </p>
            <button
              type="button"
              onClick={close}
              autoFocus
              className="mt-5 inline-flex min-h-[50px] w-full items-center justify-center rounded-[14px] bg-[#5f4bc6] px-5 text-sm font-bold text-white outline-none hover:bg-[#503db5] focus-visible:ring-4 focus-visible:ring-violet-200"
            >
              Back to my file
            </button>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-700">{detail.message}</p>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Your work is safe here.
              {detail.identityType === "guest" ? " Signing up or signing in will not close it." : null}
            </p>
            {detail.identityType === "guest" ? (
              <div className="mt-5">
                <ExportAuthPanel onSignedIn={handleSignedIn} />
              </div>
            ) : (
              <button
                type="button"
                onClick={close}
                className="mt-5 inline-flex min-h-[50px] w-full items-center justify-center rounded-[14px] bg-[#5f4bc6] px-5 text-sm font-bold text-white outline-none hover:bg-[#503db5] focus-visible:ring-4 focus-visible:ring-violet-200"
              >
                Back to my file
              </button>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
