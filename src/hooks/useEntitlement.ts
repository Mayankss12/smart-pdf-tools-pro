"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { getAnonymousId } from "@/lib/anonymous-identity";
import { getEntitlementPlan, type UserTier } from "@/lib/entitlements";
import {
  EXPORT_BURST,
} from "@/lib/export-limits";
import { getExportDenialMessage } from "@/lib/export-entitlement";
import { announceExportBlocked } from "@/lib/export-notice";
import type { ExportStatusFields } from "@/lib/export-status";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export type ExportKind = "clean" | "watermarked" | "blocked";

export type EntitlementStatus = ExportStatusFields & {
  identityType: "guest" | "user";
  tier: UserTier;
  watermarkedExportsUsed: number;
  blockedExportsCount: number;
  isUnlimited: boolean;
  planLabel: string;
};

export type RecordExportResult = EntitlementStatus & {
  allowed: boolean;
  exportKind: ExportKind;
  error?: string;
};

type UseEntitlementState = {
  status: EntitlementStatus;
  loading: boolean;
  error: string | null;
};

const guestPlan = getEntitlementPlan("guest");

const DEFAULT_STATUS: EntitlementStatus = {
  identityType: "guest",
  tier: "guest",
  cleanExportLimit: guestPlan.cleanExportLimit,
  exportWindowHours: guestPlan.exportWindowHours,
  cleanExportsUsed: 0,
  cleanExportsRemaining: guestPlan.cleanExportLimit,
  windowResetsAt: null,
  burstLimit: EXPORT_BURST.limit,
  burstWindowHours: EXPORT_BURST.windowHours,
  burstRemaining: EXPORT_BURST.limit,
  burstResetsAt: null,
  blockedBy: null,
  nextExportAt: null,
  watermarkedExportsUsed: 0,
  blockedExportsCount: 0,
  canExportClean: true,
  isUnlimited: false,
  planLabel: guestPlan.label,
};

async function parseJsonResponse<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function buildStatusUrl(anonymousId: string | null) {
  const params = new URLSearchParams();

  if (anonymousId) {
    params.set("anonymousId", anonymousId);
  }

  const query = params.toString();

  return query ? `/api/entitlements/status?${query}` : "/api/entitlements/status";
}

export function useEntitlement() {
  const [state, setState] = useState<UseEntitlementState>({
    status: DEFAULT_STATUS,
    loading: true,
    error: null,
  });

  const anonymousId = useMemo(() => getAnonymousId(), []);
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  const refresh = useCallback(async () => {
    if (!supabase) {
      setState({
        status: DEFAULT_STATUS,
        loading: false,
        error: null,
      });
      return DEFAULT_STATUS;
    }

    setState((current) => ({
      ...current,
      loading: true,
      error: null,
    }));

    try {
      const response = await fetch(buildStatusUrl(anonymousId), {
        method: "GET",
        cache: "no-store",
        credentials: "include",
      });

      const payload = await parseJsonResponse<EntitlementStatus>(response);

      if (!response.ok || !payload) {
        throw new Error("Unable to load entitlement status.");
      }

      setState({
        status: payload,
        loading: false,
        error: null,
      });

      return payload;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to load entitlement status.";

      setState((current) => ({
        ...current,
        loading: false,
        error: message,
      }));

      return null;
    }
  }, [anonymousId, supabase]);

  const recordExport = useCallback(
    async ({
      toolKey,
      exportKind = "clean",
    }: {
      toolKey: string;
      exportKind?: ExportKind;
    }): Promise<RecordExportResult> => {
      if (!supabase) {
        const payload: RecordExportResult = {
          ...state.status,
          allowed: true,
          exportKind,
        };
        setState((current) => ({
          ...current,
          loading: false,
          error: null,
        }));
        return payload;
      }

      try {
        const response = await fetch("/api/entitlements/record-export", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          cache: "no-store",
          credentials: "include",
          body: JSON.stringify({
            anonymousId,
            toolKey,
            exportKind,
          }),
        });

        const payload = await parseJsonResponse<RecordExportResult>(response);

        if (!payload) {
          throw new Error("Unable to record export usage.");
        }

        // Error responses carry no status, so keep the last known one.
        const nextStatus: Partial<RecordExportResult> = { ...payload };
        delete nextStatus.allowed;
        delete nextStatus.exportKind;
        delete nextStatus.error;

        setState((current) => ({
          ...current,
          status: payload.identityType
            ? (nextStatus as EntitlementStatus)
            : current.status,
          error: payload.error ?? null,
        }));

        if (!payload.allowed) {
          const asking = payload.identityType ? payload : { ...state.status, ...payload };
          announceExportBlocked({
            message: getExportDenialMessage(asking),
            identityType: asking.identityType,
          });
        }

        return payload;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unable to record export usage.";

        setState((current) => ({
          ...current,
          error: message,
        }));

        announceExportBlocked({ message, identityType: state.status.identityType });

        return {
          ...state.status,
          allowed: false,
          exportKind: "blocked",
          error: message,
        };
      }
    },
    [anonymousId, state.status, supabase],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const {
      data: { subscription },
    } =
      supabase?.auth.onAuthStateChange(() => {
        void refresh();
      }) ?? { data: { subscription: null } };

    function handleFocus() {
      void refresh();
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      subscription?.unsubscribe();
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refresh, supabase]);

  return {
    ...state.status,
    loading: state.loading,
    error: state.error,
    refresh,
    recordExport,
  };
}
