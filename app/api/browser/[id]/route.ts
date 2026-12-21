import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { NextResponse } from "next/server";

// Local patch: whether this session's agent-browser (session `pi-<id>`, started by the
// browser-panel extension) is running, and the dashboard URL that shows it live.
const SOCKET_DIR = process.env.AGENT_BROWSER_SOCKET_DIR ?? join(homedir(), ".agent-browser");
const DASHBOARD_URL_FILE = process.env.AB_DASHBOARD_URL_FILE ?? "/run/ab-dashboard/url";

export const dynamic = "force-dynamic";

async function readTrimmed(path: string): Promise<string> {
  try {
    return (await readFile(path, "utf8")).trim();
  } catch {
    return "";
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const headers = { "cache-control": "no-store" };
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: "invalid session id" }, { status: 400, headers });
  const base = join(SOCKET_DIR, `pi-${id}`);
  const [pidText, portText] = await Promise.all([readTrimmed(`${base}.pid`), readTrimmed(`${base}.stream`)]);
  const port = Number(portText);
  if (!isAlive(Number(pidText)) || !Number.isInteger(port) || port <= 0) {
    return NextResponse.json({ running: false }, { headers });
  }
  const dashboard = await readTrimmed(DASHBOARD_URL_FILE);
  if (!dashboard) return NextResponse.json({ running: true, port, frameUrl: null }, { headers });
  const url = new URL(dashboard);
  url.searchParams.set("port", String(port));
  return NextResponse.json({ running: true, port, frameUrl: url.toString() }, { headers });
}
