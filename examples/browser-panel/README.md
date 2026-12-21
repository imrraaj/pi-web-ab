# browser-panel

A live Chromium per pi session, driven by the agent's `browser_*` tools and shown in a pinned
**Browser** tab in Pi Web. You watch the agent browse in real time and can take over with mouse
and keyboard.

Built on [agent-browser](https://github.com/vercel-labs/agent-browser).

## Tools

`browser_open`, `browser_snapshot`, `browser_click`, `browser_fill`, `browser_press`,
`browser_scroll`, `browser_navigate`, `browser_tabs`, `browser_read`, `browser_screenshot`,
`browser_run`, `browser_close`, plus the `/browser` command.

## How it works

```
agent ──browser_open──▶ extension ──▶ agent-browser --session pi-<sessionId> ──▶ Chromium
                           │                         │
                           │ pi-web/v1/claim-ui      │ stream WebSocket (frames + input)
                           │ { frameUrl, ... }       ▼
                           ▼                  agent-browser dashboard (127.0.0.1:4848)
Pi Web ── Browser tab ── <iframe frameUrl> ─────────▶ https://browser.example.com
   ▲
   └── GET /api/browser/<id>  (reads ~/.agent-browser/pi-<id>.{pid,stream}; running? + frameUrl)
```

1. The agent calls `browser_open`. The extension starts agent-browser session `pi-<sessionId>`,
   so sessions never share a browser.
2. The extension emits a Pi Web UI claim whose `frameUrl` is the dashboard URL, deep-linked to
   that session's stream port.
3. Pi Web pins a **Browser** tab and frames the dashboard, which renders live frames and forwards
   input.
4. `/api/browser/<id>` polls the session's runtime files, so the tab shows its state and opens on
   launch.

The Pi Web side of this lives in `components/BrowserPanel.tsx`, `app/api/browser/[id]/route.ts`,
and the `frameUrl` / `openerToolCallId` additions to the UI claim protocol (`lib/web-plugins.ts`,
`lib/extension-ui-host.ts`, `lib/types.ts`). An unpatched Pi Web ignores `frameUrl` and draws the
fallback card in `web/panel.ts`.

## Setup

1. Install agent-browser and a Chromium: `npm i -g agent-browser && agent-browser install`.
2. Install the extension: copy this directory to `~/.pi/agent/extensions/browser-panel/`.
3. Serve the dashboard over HTTPS on its own origin (see `deploy/`):
   - `deploy/ab-dashboard-up` → `/usr/local/bin/`, plus `ab-dashboard.service` and the
     health timer. Set `AB_DASHBOARD_ORIGIN`.
   - `deploy/nginx-ab-dashboard.conf`: replace `browser.example.com` and `pi.example.com`.
4. Run this fork's Pi Web build with `PI_BROWSER_PANEL=1` (see `deploy/piweb-browser-panel.conf`).

### Environment

| Variable | Default | Purpose |
|---|---|---|
| `AB_DASHBOARD_URL_FILE` | `/run/ab-dashboard/url` | File holding the dashboard's private token URL (mode 600) |
| `AGENT_BROWSER_SOCKET_DIR` | `~/.agent-browser` | Where Pi Web looks for session `.pid` / `.stream` files |
| `BROWSER_PANEL_CHROME` | unset | Specific Chrome binary for agent-browser |
| `PI_BROWSER_PANEL` | unset | `1` makes tool output say the browser is shown in Pi Web |

As root, Chrome is started with `--no-sandbox,--disable-dev-shm-usage` unless `AGENT_BROWSER_ARGS`
is set.

## Security

The dashboard URL carries an access token in its fragment. Keep the URL file private, restrict
framing with `frame-ancestors`, and treat the token like a password.

## Roadmap

- Native viewer: proxy the session's stream WebSocket through Pi Web and draw it on a canvas,
  dropping the separate dashboard origin, its token, and the iframe.
- Clean up stale session files and idle browsers.
