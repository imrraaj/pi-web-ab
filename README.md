# Pi Web + Live Agent Browser

A fork of [Pi Web](https://github.com/agegr/pi-web), the browser UI for the
[pi coding agent](https://github.com/earendil-works/pi), that gives every agent session its own
real Chromium. The agent drives it with `browser_*` tools, and you watch it live in a pinned
**Browser** tab next to the chat. You can also take over with your mouse and keyboard at any time.

The name is **pi-web-ab**, where **ab** stands for
[**agent-browser**](https://github.com/vercel-labs/agent-browser), the Vercel Labs tool that runs
the browser underneath.

[![Demo: the agent rickrolls itself. It opens YouTube, searches, and plays the video live in the Browser tab](./docs/browser-panel/demo.gif)](./docs/browser-panel/demo.mp4)

*The agent is asked to "rickroll yourself". It opens YouTube, searches, waits out the ads, and
plays the video, all streamed live into Pi Web.
[Full-quality video](./docs/browser-panel/demo.mp4) (sped up 4× in the GIF).*

### What the agent did in the demo

It got one prompt ("Rickroll yourself… make sure it's playing") and used the page the way a person
would:

1. **Opened YouTube** (`browser_open`). Pi Web's Browser tab opened by itself and started
   streaming the page.
2. **Looked at the page.** It read the page structure (`browser_snapshot`) and took a screenshot
   to find the search box.
3. **Searched like a person.** It typed "Rick Astley Never Gonna Give You Up" into the search box
   and pressed Enter (`browser_fill`).
4. **Picked the right result.** It read the results and clicked the official music video
   (`browser_click`).
5. **Noticed the ad.** On checking the player, it saw an Apple ad playing ("1 of 2"), not the
   video.
6. **Waited for the ad to end.** It watched the player until the ads finished, without skipping
   ahead or reloading.
7. **Checked that it was really playing.** It confirmed the video was unpaused, unmuted, at 720p
   and moving forward (4.2s → 10.1s of 3:34), then described what was on screen.

The whole time, the run was visible live in the Browser tab, and anyone watching could have taken
the mouse.

## What this fork adds

- **One browser per session.** Each pi session gets its own
  [agent-browser](https://github.com/vercel-labs/agent-browser) session (`pi-<sessionId>`), so
  conversations never share tabs, cookies or state.
- **Browser tools for the agent:** `browser_open`, `browser_navigate`, `browser_snapshot`,
  `browser_click`, `browser_fill`, `browser_press`, `browser_scroll`, `browser_tabs`,
  `browser_read`, `browser_screenshot`, `browser_run`, `browser_close`, plus a `/browser` command.
- **Live view in Pi Web.** A pinned **Browser** tab opens by itself when the agent launches
  Chrome and streams the page in real time, with input forwarded so a human can step in.
- **A protocol extension for UI claims.** Extensions can ask Pi Web to show an external live view
  (`frameUrl`) and tie it to the tool call that opened it (`openerToolCallId`).

## How it works

```
agent ──browser_open──▶ browser-panel extension ──▶ agent-browser --session pi-<id> ──▶ Chromium
                              │                                  │
                              │ pi-web/v1/claim-ui { frameUrl }  │ stream WebSocket (frames + input)
                              ▼                                  ▼
Pi Web ── Browser tab ── <iframe frameUrl> ────────▶ agent-browser dashboard (:4848)
   ▲
   └── GET /api/browser/<id>   running? + live-view URL (from the session's .pid / .stream files)
```

| Piece | Where |
|---|---|
| Extension (tools, launch, UI claim) | [`examples/browser-panel/`](./examples/browser-panel/) |
| Browser tab and status polling | `components/BrowserPanel.tsx`, `components/AppShell.tsx`, `components/TabBar.tsx` |
| Session status API | `app/api/browser/[id]/route.ts` |
| `frameUrl` / `openerToolCallId` in UI claims | `lib/web-plugins.ts`, `lib/extension-ui-host.ts`, `lib/types.ts` |
| Server deployment templates (systemd, nginx) | [`examples/browser-panel/deploy/`](./examples/browser-panel/deploy/) |

## Run it locally

Requires Node.js, [pi](https://github.com/earendil-works/pi) set up with a model, and ffmpeg (only
for recording).

```bash
# 1. agent-browser and its Chromium
npm i -g agent-browser && agent-browser install

# 2. the extension
ln -s "$PWD/examples/browser-panel" ~/.pi/agent/extensions/browser-panel

# 3. the live-view dashboard (loopback needs no token)
env -u XDG_RUNTIME_DIR agent-browser dashboard start --port 4848
echo "http://127.0.0.1:4848/" > /tmp/ab-dashboard-url

# 4. Pi Web
npm install && npm run build
PI_BROWSER_PANEL=1 AB_DASHBOARD_URL_FILE=/tmp/ab-dashboard-url \
  node bin/pi-web.js --hostname 127.0.0.1 --port 30141
```

Open http://127.0.0.1:30141 and ask the agent to browse somewhere.

> Start the dashboard without `XDG_RUNTIME_DIR`. The extension keeps its sessions in
> `~/.agent-browser`, and with the variable set the dashboard looks somewhere else and shows
> "No browser connected".

For hosting it behind HTTPS on a server, see
[`examples/browser-panel/README.md`](./examples/browser-panel/README.md).

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PI_BROWSER_PANEL` | unset | `1` tells the extension its browser is shown in Pi Web |
| `AB_DASHBOARD_URL_FILE` | `/run/ab-dashboard/url` | File holding the dashboard URL (with its token when remote) |
| `AGENT_BROWSER_SOCKET_DIR` | `~/.agent-browser` | Where Pi Web reads session `.pid` / `.stream` files |
| `BROWSER_PANEL_CHROME` | unset | Use a specific Chrome binary |

## Development

```bash
npm install
npm run dev          # http://127.0.0.1:30141
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

## Roadmap

- Native viewer: proxy the session's stream WebSocket through Pi Web and draw it on a canvas,
  removing the separate dashboard, its token and the iframe.
- Clean up idle browsers and stale session files.

## Credits

Built on [Pi Web](https://github.com/agegr/pi-web) by agegr and
[agent-browser](https://github.com/vercel-labs/agent-browser) by Vercel Labs. For everything else
Pi Web does (sessions, models, files, terminals, the desktop apps), see the
[upstream README](https://github.com/agegr/pi-web#readme).

MIT licensed, like upstream. See [LICENSE](./LICENSE).
