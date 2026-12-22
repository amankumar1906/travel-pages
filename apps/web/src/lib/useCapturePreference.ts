import { useCallback, useEffect, useRef, useState } from "react";

type Preference = "loading" | "on" | "off" | "unavailable" | "error";
type Endpoint = "/api/plan/capture" | "/api/ops/capture";

export function useCapturePreference(endpoint: Endpoint) {
  const [state, setState] = useState<Preference>("loading");
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async (enabled?: boolean) => {
    // Focus can change while a preference is being saved in this tab.
    if (request.current && enabled === undefined) return;
    request.current?.abort();
    const controller = request.current = new AbortController();
    const { signal } = controller;
    try {
      if (enabled !== undefined) {
        setSaving(true);
        const saved = await fetch(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }), redirect: "error",
        });
        if (!saved.ok) throw new Error();
      }
      // Confirm the cookie took effect before telling the user logging is off.
      const response = await fetch(endpoint, { signal, cache: "no-store", redirect: "error" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (typeof data.available !== "boolean" || typeof data.enabled !== "boolean" ||
        (enabled !== undefined && data.enabled !== enabled)) throw new Error();
      if (!signal.aborted) setState(!data.available ? "unavailable" : data.enabled ? "on" : "off");
    } catch {
      if (!signal.aborted) setState("error");
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setSaving(false);
      }
    }
  }, [endpoint]);

  useEffect(() => {
    const check = () => { void refresh(); };
    check();
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("focus", check);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh]);

  return { state, saving, refresh };
}
