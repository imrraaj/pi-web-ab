// browser-panel: a real Chromium per pi session, driven by the agent's browser_* tools and shown
// live in a Pi Web right-panel tab (/browser).
//
// The browser is agent-browser's own: each pi session gets the agent-browser session
// `pi-<session id>`, so threads never share a daemon, and its tabs are the browser's tabs.
// The panel frames agent-browser's observability dashboard (served over HTTPS by the host; its
// private token URL is read from AB_DASHBOARD_URL_FILE), deep-linked to this session's stream port. Framing a URL is the
// `frameUrl` field of the claim, which this host's patched Pi Web understands; an unpatched one
// draws web/panel.ts instead, and the pi CLI shows the text panel below.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { Type } from "typebox";

const DASHBOARD_URL_FILE = process.env.AB_DASHBOARD_URL_FILE ?? "/run/ab-dashboard/url";
const VIEWPORT = { width: "1440", height: "900" };
const OUTPUT_LIMIT = 40_000;

// Optional: a specific Chrome build (e.g. a Playwright Chromium) via BROWSER_PANEL_CHROME; otherwise
// agent-browser picks its own. Running as root, Chrome needs --no-sandbox.
const CHROME = process.env.BROWSER_PANEL_CHROME;
if (CHROME && !process.env.AGENT_BROWSER_EXECUTABLE_PATH && existsSync(CHROME)) process.env.AGENT_BROWSER_EXECUTABLE_PATH = CHROME;
if (!process.env.AGENT_BROWSER_ARGS && process.getuid?.() === 0) process.env.AGENT_BROWSER_ARGS = "--no-sandbox,--disable-dev-shm-usage";

function clip(text: string, limit = OUTPUT_LIMIT): string {
  return text.length > limit ? `${text.slice(0, limit)}\n… (${text.length - limit} more characters cut)` : text;
}

function ref(target: string): string {
  const t = target.trim();
  return /^e\d+$/.test(t) ? `@${t}` : t;
}

/** The dashboard's private URL (it carries the access token), opened on one session's stream. */
function dashboardUrl(port?: number): string | undefined {
  try {
    const url = new URL(readFileSync(DASHBOARD_URL_FILE, "utf8").trim());
    if (port) url.searchParams.set("port", String(port));
    return url.toString();
  } catch {
    return undefined;
  }
}

export default function browserPanel(pi: ExtensionAPI) {
  let panelOpen = false;
  let sized = false;

  const sessionName = (ctx: ExtensionContext) => `pi-${ctx.sessionManager.getSessionId()}`;

  async function ab(ctx: ExtensionContext, args: string[], signal?: AbortSignal, timeout = 60_000): Promise<string> {
    // Without XDG_RUNTIME_DIR agent-browser keeps its sockets in ~/.agent-browser, where the
    // dashboard (a system service) finds them, however pi itself was started.
    const result = await pi.exec("env", ["-u", "XDG_RUNTIME_DIR", "agent-browser", "--session", sessionName(ctx), ...args], { signal, timeout });
    const out = `${result.stdout}${result.stderr ? `\n${result.stderr}` : ""}`.trim();
    if (result.code !== 0 || out.startsWith("✗")) throw new Error(out || `agent-browser ${args[0]} failed (exit ${result.code})`);
    return out;
  }

  async function status(ctx: ExtensionContext): Promise<{ launched: boolean; port?: number }> {
    try {
      const json = JSON.parse(await ab(ctx, ["stream", "status", "--json"], undefined, 15_000));
      return { launched: Boolean(json?.data?.lifecycle?.effectiveLaunch?.browserLaunched), port: json?.data?.port };
    } catch {
      return { launched: false };
    }
  }

  /** A launched browser for this session, at the panel's viewport size. */
  async function ensureLaunched(ctx: ExtensionContext, url = "about:blank"): Promise<void> {
    if (!(await status(ctx)).launched) {
      await ab(ctx, ["open", url]);
      sized = false;
    }
    if (!sized) {
      await ab(ctx, ["set", "viewport", VIEWPORT.width, VIEWPORT.height]).catch(() => "");
      sized = true;
    }
  }

  async function where(ctx: ExtensionContext): Promise<string> {
    const [title, url] = await Promise.all([
      ab(ctx, ["get", "title"], undefined, 15_000).catch(() => ""),
      ab(ctx, ["get", "url"], undefined, 15_000).catch(() => ""),
    ]);
    return `Page: ${title || "(untitled)"} — ${url}`;
  }

  // Set by piweb.service: the patched Pi Web shows this browser in its own Browser tab.
  const inPiWeb = process.env.PI_BROWSER_PANEL === "1";

  const panelHint = (ctx: ExtensionContext) =>
    inPiWeb
      ? "\nThe person is watching this browser live in Pi Web's Browser tab (right panel), which opens by itself."
      : "\nThe person can watch and use this browser live by typing /browser.";

  /**
   * The right-panel tab framing the dashboard on this session's browser. From a tool call,
   * `openerToolCallId` lets the patched pi-web honour it outside a command; the returned
   * promise settles when the panel closes, so tools must not await it.
   */
  function openPanel(ctx: ExtensionContext, port: number | undefined, frameUrl: string, openerToolCallId?: string): Promise<void> {
    panelOpen = true;
    const name = sessionName(ctx);
    return ctx.ui
      .custom<void>((_tui, _theme, _keybindings, done) => {
        // Sent before any await (ADR 0008).
        pi.events.emit("pi-web/v1/claim-ui", {
          entry: "./web/panel.ts",
          placement: "panel",
          frameUrl,
          props: () => ({ session: name, port }),
          ...(openerToolCallId ? { openerToolCallId } : {}),
        });
        // The pi CLI: where the browser is.
        return {
          render: (width: number) =>
            [`Browser ${name} (stream port ${port ?? "?"})`, "Watch it in Pi Web's Browser panel or agent-browser's dashboard.", "Esc closes this panel"].map((l) =>
              l.slice(0, Math.max(10, width)),
            ),
          handleInput(data: string) {
            if (data === "\u001b" || data === "q") done();
          },
          invalidate() {},
        };
      })
      .catch(() => undefined)
      .finally(() => {
        panelOpen = false;
      });
  }

  type Run = (ctx: ExtensionContext, signal?: AbortSignal) => Promise<string>;

  /** Run one browser action and answer with its output and where the page is now. */
  async function act(ctx: ExtensionContext, signal: AbortSignal | undefined, run: Run, launchUrl?: string, toolCallId?: string) {
    const wasLaunched = (await status(ctx)).launched;
    if (!wasLaunched) await ensureLaunched(ctx, launchUrl);
    else if (!sized) await ensureLaunched(ctx);
    const output = launchUrl && !wasLaunched ? `Opened ${launchUrl}` : await run(ctx, signal);
    const note = wasLaunched ? "" : panelHint(ctx);
    const text = `${clip(output)}\n\n${await where(ctx)}${note}`;
    return { content: [{ type: "text" as const, text }], details: { session: sessionName(ctx) } };
  }

  // ---------- tools ----------

  pi.registerTool({
    name: "browser_open",
    label: "Browser",
    description:
      "Open a URL in this session's browser, a real Chromium the person can watch and use live in the Browser panel (/browser). Starts the browser on first use; later calls navigate the current tab, or open a new tab with new_tab.",
    parameters: Type.Object({
      url: Type.String({ description: "The URL to open" }),
      new_tab: Type.Optional(Type.Boolean({ description: "Open it in a new tab instead of the current one" })),
    }),
    async execute(id: string, params: { url: string; new_tab?: boolean }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, (c, s) => ab(c, params.new_tab ? ["tab", "new", params.url] : ["open", params.url], s), params.url, id);
    },
  });

  pi.registerTool({
    name: "browser_snapshot",
    label: "Browser",
    description:
      "The current page's accessibility tree with element refs (e1, e2, …) for browser_click and browser_fill. Interactive elements only unless full is true.",
    parameters: Type.Object({
      full: Type.Optional(Type.Boolean({ description: "Include non-interactive content too" })),
      selector: Type.Optional(Type.String({ description: "Limit to a CSS selector's subtree" })),
    }),
    async execute(_id: string, params: { full?: boolean; selector?: string }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      const args = ["snapshot", ...(params.full ? [] : ["-i", "-c"]), ...(params.selector ? ["-s", params.selector] : [])];
      return act(ctx, signal, (c, s) => ab(c, args, s));
    },
  });

  pi.registerTool({
    name: "browser_click",
    label: "Browser",
    description: "Click an element: a ref from browser_snapshot (e3 or @e3) or a CSS selector.",
    parameters: Type.Object({ target: Type.String({ description: "Ref (e3) or CSS selector" }) }),
    async execute(_id: string, params: { target: string }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, (c, s) => ab(c, ["click", ref(params.target)], s));
    },
  });

  pi.registerTool({
    name: "browser_fill",
    label: "Browser",
    description: "Clear a field and type text into it; submit presses Enter afterwards.",
    parameters: Type.Object({
      target: Type.String({ description: "Ref (e3) or CSS selector of the field" }),
      text: Type.String({ description: "Text to enter" }),
      submit: Type.Optional(Type.Boolean({ description: "Press Enter after filling" })),
    }),
    async execute(_id: string, params: { target: string; text: string; submit?: boolean }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, async (c, s) => {
        let out = await ab(c, ["fill", ref(params.target), params.text], s);
        if (params.submit) out += `\n${await ab(c, ["press", "Enter"], s)}`;
        return out;
      });
    },
  });

  pi.registerTool({
    name: "browser_press",
    label: "Browser",
    description: "Press a key or chord in the page, such as Enter, Tab, Escape, ArrowDown or Control+a.",
    parameters: Type.Object({ key: Type.String({ description: "Key name or chord" }) }),
    async execute(_id: string, params: { key: string }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, (c, s) => ab(c, ["press", params.key], s));
    },
  });

  pi.registerTool({
    name: "browser_scroll",
    label: "Browser",
    description: "Scroll the page.",
    parameters: Type.Object({
      direction: Type.Union([Type.Literal("up"), Type.Literal("down"), Type.Literal("left"), Type.Literal("right")]),
      pixels: Type.Optional(Type.Integer({ minimum: 1, description: "How far, default 800" })),
    }),
    async execute(_id: string, params: { direction: string; pixels?: number }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, (c, s) => ab(c, ["scroll", params.direction, String(params.pixels ?? 800)], s));
    },
  });

  pi.registerTool({
    name: "browser_navigate",
    label: "Browser",
    description: "Go back, forward, or reload the current tab.",
    parameters: Type.Object({ action: Type.Union([Type.Literal("back"), Type.Literal("forward"), Type.Literal("reload")]) }),
    async execute(_id: string, params: { action: string }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, (c, s) => ab(c, [params.action], s));
    },
  });

  pi.registerTool({
    name: "browser_tabs",
    label: "Browser",
    description: "List, switch to, open or close tabs. Tab ids look like t1, t2 (from list).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("switch"), Type.Literal("new"), Type.Literal("close")]),
      tab: Type.Optional(Type.String({ description: "Tab id for switch or close, e.g. t2" })),
      url: Type.Optional(Type.String({ description: "URL for new" })),
    }),
    async execute(_id: string, params: { action: string; tab?: string; url?: string }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      const args =
        params.action === "list" ? ["tab", "list"]
        : params.action === "switch" ? ["tab", params.tab ?? ""]
        : params.action === "new" ? ["tab", "new", ...(params.url ? [params.url] : [])]
        : ["tab", "close", ...(params.tab ? [params.tab] : [])];
      return act(ctx, signal, (c, s) => ab(c, args, s));
    },
  });

  pi.registerTool({
    name: "browser_read",
    label: "Browser",
    description: "The visible text of the current page, or of one element by CSS selector.",
    parameters: Type.Object({ selector: Type.Optional(Type.String({ description: "CSS selector, default body" })) }),
    async execute(_id: string, params: { selector?: string }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      return act(ctx, signal, (c, s) => ab(c, ["get", "text", params.selector ?? "body"], s));
    },
  });

  pi.registerTool({
    name: "browser_screenshot",
    label: "Browser",
    description: "A screenshot of what the page shows now, returned as an image (only useful to models that read images).",
    parameters: Type.Object({}),
    async execute(id: string, _params: unknown, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      const path = `/tmp/pi-browser-${id.replace(/[^A-Za-z0-9_-]/g, "")}.png`;
      const result = await act(ctx, signal, (c, s) => ab(c, ["screenshot", path], s));
      try {
        const data = readFileSync(path).toString("base64");
        return { ...result, content: [...result.content, { type: "image" as const, data, mimeType: "image/png" }] };
      } finally {
        rmSync(path, { force: true });
      }
    },
  });

  pi.registerTool({
    name: "browser_run",
    label: "Browser",
    description:
      "Run any other agent-browser command on this session's browser, as its argument list, e.g. [\"eval\", \"document.title\"], [\"select\", \"@e4\", \"Blue\"], [\"wait\", \"--text\", \"Done\"], [\"get\", \"attr\", \"@e2\", \"href\"]. The session flag is added for you.",
    parameters: Type.Object({ args: Type.Array(Type.String(), { minItems: 1 }) }),
    async execute(_id: string, params: { args: string[] }, signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      if (params.args.some((a) => a === "--session" || a === "close" || a === "connect" || a === "--cdp")) {
        throw new Error("Use browser_close to close the browser; the session is set for you.");
      }
      return act(ctx, signal, (c, s) => ab(c, params.args, s));
    },
  });

  pi.registerTool({
    name: "browser_close",
    label: "Browser",
    description: "Close this session's browser when the task is done. It frees a Chromium process.",
    parameters: Type.Object({}),
    async execute(_id: string, _params: unknown, _signal: AbortSignal, _u: unknown, ctx: ExtensionContext) {
      await ab(ctx, ["close"], undefined, 20_000).catch(() => "");
      sized = false;
      return { content: [{ type: "text" as const, text: "Closed the browser." }], details: { session: sessionName(ctx) } };
    },
  });

  // ---------- the panel ----------

  pi.registerCommand("browser", {
    description: "Show this session's browser live beside the chat (optionally open a URL first)",
    handler: async (args: string, ctx: ExtensionContext) => {
      const url = args.trim();
      try {
        await ensureLaunched(ctx, url || "about:blank");
        if (url && (await ab(ctx, ["get", "url"]).catch(() => "")) !== url) await ab(ctx, ["open", url]).catch(() => "");
      } catch (error) {
        ctx.ui.notify(`Could not start the browser: ${error instanceof Error ? error.message : String(error)}`, "error");
        return;
      }
      const { port } = await status(ctx);
      const frameUrl = dashboardUrl(port);
      if (!frameUrl) {
        ctx.ui.notify(`The browser dashboard is not running (no ${DASHBOARD_URL_FILE}); start ab-dashboard.service.`, "error");
        return;
      }
      if (inPiWeb) {
        ctx.ui.notify("The browser is running; it shows in the Browser tab of the right panel.", "info");
        return;
      }
      if (ctx.mode !== "tui") {
        ctx.ui.notify("The browser is running; open the Browser panel from Pi Web.", "info");
        return;
      }
      if (panelOpen) {
        ctx.ui.notify("The browser panel is already open.", "info");
        return;
      }
      await openPanel(ctx, port, frameUrl);
    },
  });
}
