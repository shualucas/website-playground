import { useEffect, useState } from "react";

export function useListening() {
  const [listening, setListening] = useState({ track: null, recent: [], status: "loading", stale: false });
  useEffect(() => {
    let alive = true, current = null, timer = null, failures = 0, nextAt = 0;
    const schedule = delay => {
      clearTimeout(timer);
      nextAt = Date.now() + delay;
      if (alive && !document.hidden) timer = setTimeout(update, delay);
    };
    const update = async () => {
      if (document.hidden || current) return;
      if (Date.now() < nextAt) { schedule(nextAt - Date.now()); return; }
      const controller = new AbortController(); current = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      let delay = 20000;
      try {
        const response = await fetch("/api/listening", { signal: controller.signal });
        const data = response.status === 204 ? null : await response.json();
        const retryAfter = Number(response.headers.get("Retry-After"));
        if (retryAfter > 0 && Number.isFinite(retryAfter)) delay = Math.max(delay, Math.min(86400000, retryAfter * 1000));
        if (response.status === 503 && data?.code === "LISTENING_NOT_CONFIGURED") {
          delay = Math.max(delay, 900000);
          if (alive) setListening(previous => ({ ...previous, status: "unconfigured", stale: true }));
          return;
        }
        if (!response.ok) throw new Error("Unavailable");
        failures = 0;
        if (data?.stale) delay = Math.max(delay, 60000);
        if (response.status === 204) delay = 900000;
        if (alive) setListening({ track: data?.track?.title ? data.track : null, recent: Array.isArray(data?.recent) ? data.recent.slice(0, 5) : [], status: data?.stale ? "unavailable" : response.status === 204 ? "unconfigured" : "ready", stale: Boolean(data?.stale) });
      } catch {
        if (alive && !document.hidden) {
          failures++;
          delay = Math.max(delay, Math.min(300000, 20000 * 2 ** Math.min(failures, 4)));
          setListening(previous => ({ ...previous, status: "unavailable", stale: true }));
        }
      } finally {
        clearTimeout(timeout);
        if (current === controller) current = null;
        if (alive) schedule(delay);
      }
    };
    const visibility = () => { if (document.hidden) { clearTimeout(timer); current?.abort(); } else void update(); };
    void update();
    document.addEventListener("visibilitychange", visibility);
    return () => { alive = false; current?.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); };
  }, []);
  return listening;
}
