// A refused export is announced here and shown by <ExportBlockedNotice />, so
// every tool shows it the same way without its own handling.
export const EXPORT_BLOCKED_EVENT = "pdfmantra:export-blocked";

export type ExportBlockedDetail = {
  readonly message: string;
  readonly identityType: "guest" | "user";
};

export function announceExportBlocked(detail: ExportBlockedDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EXPORT_BLOCKED_EVENT, { detail }));
}
