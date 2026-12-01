import {
  ACCOUNT_EXPORT_ALLOWANCE,
  GUEST_EXPORT_ALLOWANCE,
} from "./export-limits";

export type UserTier = "guest" | "free" | "plus" | "pro" | "admin";

export type EntitlementPlan = {
  tier: UserTier;
  label: string;
  // Clean exports allowed per 24 hours. Paid tiers use a very large number.
  // The 5-per-5-hours burst limit is shared by guest and free (see export-limits).
  cleanExportLimit: number;
  // Length of that window in hours; 0 when the tier has no window.
  exportWindowHours: number;
  maxFileSizeMb: number;
  maxPagesPerFile: number;
  canExportClean: boolean;
  canUseCoreTools: boolean;
  canUseAdvancedTools: boolean;
  canUseBackendTools: boolean;
  canUseBatchTools: boolean;
  showsUpgradePrompt: boolean;
};

export const PDFMANTRA_TIERS: Record<UserTier, EntitlementPlan> = {
  guest: {
    tier: "guest",
    label: "Guest",
    cleanExportLimit: GUEST_EXPORT_ALLOWANCE.daily.limit,
    exportWindowHours: GUEST_EXPORT_ALLOWANCE.daily.windowHours,
    maxFileSizeMb: 50,
    maxPagesPerFile: 50,
    canExportClean: true,
    canUseCoreTools: true,
    canUseAdvancedTools: false,
    canUseBackendTools: false,
    canUseBatchTools: false,
    showsUpgradePrompt: true,
  },

  free: {
    tier: "free",
    label: "Free",
    cleanExportLimit: ACCOUNT_EXPORT_ALLOWANCE.daily.limit,
    exportWindowHours: ACCOUNT_EXPORT_ALLOWANCE.daily.windowHours,
    maxFileSizeMb: 100,
    maxPagesPerFile: 100,
    canExportClean: true,
    canUseCoreTools: true,
    canUseAdvancedTools: false,
    canUseBackendTools: false,
    canUseBatchTools: false,
    showsUpgradePrompt: true,
  },

  plus: {
    tier: "plus",
    label: "PDFMantra Plus",
    cleanExportLimit: 999999,
    exportWindowHours: 0,
    maxFileSizeMb: 500,
    maxPagesPerFile: 500,
    canExportClean: true,
    canUseCoreTools: true,
    canUseAdvancedTools: true,
    canUseBackendTools: false,
    canUseBatchTools: false,
    showsUpgradePrompt: false,
  },

  pro: {
    tier: "pro",
    label: "PDFMantra Pro",
    cleanExportLimit: 999999,
    exportWindowHours: 0,
    maxFileSizeMb: 1024,
    maxPagesPerFile: 1000,
    canExportClean: true,
    canUseCoreTools: true,
    canUseAdvancedTools: true,
    canUseBackendTools: true,
    canUseBatchTools: true,
    showsUpgradePrompt: false,
  },

  admin: {
    tier: "admin",
    label: "Admin",
    cleanExportLimit: 999999,
    exportWindowHours: 0,
    maxFileSizeMb: 2048,
    maxPagesPerFile: 2000,
    canExportClean: true,
    canUseCoreTools: true,
    canUseAdvancedTools: true,
    canUseBackendTools: true,
    canUseBatchTools: true,
    showsUpgradePrompt: false,
  },
};

export const PDFMANTRA_PRICING = {
  plus: {
    monthlyInr: 99,
    yearlyInr: 999,
  },
  pro: {
    monthlyInr: 249,
    yearlyInr: 2499,
  },
} as const;

export const CORE_TOOL_KEYS = [
  "merge",
  "split",
  "compress",
  "reorder",
  "delete-pages",
  "extract",
  "rotate",
  "images-to-pdf",
  "pdf-to-images",
  "page-numbers",
  "watermark",
  "fill-sign",
  "pdf-to-text",
  "pdf-to-html",
  "pdf-to-jpg",
  "pdf-to-png",
  "pdf-to-webp",
  "jpg-to-pdf",
  "png-to-pdf",
  "webp-to-pdf",
  "text-to-pdf",
  "markdown-to-pdf",
  "html-to-pdf",
  "csv-to-pdf",
  "pdf-to-word",
  "pdf-to-excel",
  "pdf-to-powerpoint",
  "docx-to-pdf",
  "xlsx-to-pdf",
  "pptx-to-pdf",
] as const;

export const ADVANCED_TOOL_KEYS = [
  "editor",
  "compare",
  "pdfa",
  "form-creator",
  "protect",
  "unlock",
  "redact",
  "watermark-remover",
  "crop",
  "flatten",
  "repair",
  "metadata",
  "bates",
  "advanced-split",
] as const;

export const BATCH_TOOL_KEYS = [
  "batch-processing",
  "workflow-chaining",
] as const;

export const BACKEND_TOOL_KEYS = [
  "ocr",
  "heic-to-pdf",
  "webpage-to-pdf",
  "translate",
] as const;

export type CoreToolKey = (typeof CORE_TOOL_KEYS)[number];
export type AdvancedToolKey = (typeof ADVANCED_TOOL_KEYS)[number];
export type BackendToolKey = (typeof BACKEND_TOOL_KEYS)[number];
export type BatchToolKey = (typeof BATCH_TOOL_KEYS)[number];

export function normalizeTier(value: string | null | undefined): UserTier {
  if (
    value === "guest" ||
    value === "free" ||
    value === "plus" ||
    value === "pro" ||
    value === "admin"
  ) {
    return value;
  }

  return "free";
}

export function getEntitlementPlan(tier: string | null | undefined) {
  return PDFMANTRA_TIERS[normalizeTier(tier)];
}

export function isUnlimitedPlan(tier: string | null | undefined) {
  const normalizedTier = normalizeTier(tier);

  return (
    normalizedTier === "plus" ||
    normalizedTier === "pro" ||
    normalizedTier === "admin"
  );
}

export function getCleanExportLimit(tier: string | null | undefined) {
  return getEntitlementPlan(tier).cleanExportLimit;
}

// The plan and daily limit that apply now. An expired paid plan must not keep
// the large limit stored with it; a limit set on a free account stays.
export function resolveExportTier(
  profile:
    | {
        readonly tier?: string | null;
        readonly tier_expires_at?: string | null;
        readonly daily_export_limit?: number | null;
      }
    | null
    | undefined,
  now: number = Date.now(),
): { tier: UserTier; cleanExportLimit: number } {
  const stored = normalizeTier(profile?.tier ?? "free");
  const expired = Boolean(
    profile?.tier_expires_at && new Date(profile.tier_expires_at).getTime() <= now,
  );
  const lapsed = expired && stored !== "free";
  const tier: UserTier = lapsed ? "free" : stored;
  const override = profile?.daily_export_limit;

  return {
    tier,
    cleanExportLimit:
      !lapsed && typeof override === "number" ? override : getCleanExportLimit(tier),
  };
}

function includesToolKey(keys: readonly string[], toolKey: string) {
  return keys.includes(toolKey);
}

export function canUseToolByTier({
  tier,
  toolKey,
}: {
  tier: string | null | undefined;
  toolKey: string;
}) {
  const plan = getEntitlementPlan(tier);

  if (includesToolKey(CORE_TOOL_KEYS, toolKey)) {
    return plan.canUseCoreTools;
  }

  if (includesToolKey(ADVANCED_TOOL_KEYS, toolKey)) {
    return plan.canUseAdvancedTools;
  }

  if (includesToolKey(BACKEND_TOOL_KEYS, toolKey)) {
    return plan.canUseBackendTools;
  }

  if (includesToolKey(BATCH_TOOL_KEYS, toolKey)) {
    return plan.canUseBatchTools;
  }

  return false;
}
