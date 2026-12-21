"use client";

import { useEffect, useState } from "react";

/** Local patch: what /api/browser/[id] reports for a session's agent-browser. */
export interface BrowserStatus {
  running: boolean;
  port?: number;
  frameUrl?: string | null;
}

const POLL_MS = 2500;

/** Polls the session's browser while the page is visible. Null until the first answer. */
export function useBrowserStatus(sessionId: string | null): BrowserStatus | null {
  const [status, setStatus] = useState<BrowserStatus | null>(null);
  useEffect(() => {
    setStatus(null);
    if (!sessionId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const response = await fetch(`/api/browser/${encodeURIComponent(sessionId)}`, { cache: "no-store" });
          if (response.ok && !stopped) {
            const next = await response.json() as BrowserStatus;
            setStatus((prev) => prev && prev.running === next.running && prev.frameUrl === next.frameUrl ? prev : next);
          }
        } catch {
          // Keep the last status through a network blip.
        }
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId]);
  return status;
}

/** The session's live browser (agent-browser's dashboard), or why there is none. */
export function BrowserPanel({ status }: { status: BrowserStatus | null }) {
  if (status?.running && status.frameUrl) {
    return (
      <iframe
        title="Browser"
        src={status.frameUrl}
        allow="clipboard-read; clipboard-write; fullscreen"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
        style={{ display: "block", width: "100%", height: "100%", border: 0, background: "#0a0a0a" }}
      />
    );
  }
  const message = !status
    ? "Checking for this session's browser…"
    : status.running
      ? "The browser is running, but the live view (ab-dashboard.service) is not."
      : "No browser running. The agent starts one when it needs to browse, and it shows up here.";
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center", color: "var(--text-dim)", fontSize: 12 }}>
      {message}
    </div>
  );
}
