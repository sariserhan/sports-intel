import { loadBroadcasters } from "./broadcasters.js";
import { loadCoaches } from "./coaches.js";
import { sportsReply } from "./sports.js";
import { loadV5 } from "./v5.js";
import { loadV4 } from "./v4.js";
import { execFile } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { promisify } from "node:util";
import type { Sql } from "postgres";

import { DAILY_WORKFLOW, REPOSITORY, loadDashboard, type Dashboard } from "./data.js";
import { LOGO_HOSTS } from "./logos.js";
import { renderDashboard } from "./page.js";
import { loadReview, loadWeekly } from "./weekly.js";
import { loadBooks } from "./books.js";
import { loadExchanges } from "./exchanges.js";
import { loadMyBets } from "./mybets.js";
import { loadUsPredictions } from "./us-predictions.js";
import { loadFootballPredictions } from "./football-predictions.js";
import { loadValueRecord } from "./value.js";
import { loadPress } from "./press.js";
import { loadAnalyst, loadUsAnalyst } from "./analyst.js";

export const DASHBOARD_PORT = 4310;
const LOOPBACK = "127.0.0.1";
const MIN_REFRESH_MS = 60_000;
const SECURITY = {
  "content-security-policy": `default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src ${LOGO_HOSTS.map((host) => `https://${host}`).join(" ")}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "cache-control": "no-store",
};

/** A second press inside this window is refused, so a double click cannot start two runs. */
const MIN_RUN_INTERVAL_MS = 10 * 60_000;

export type RunState = "started" | "busy" | "failed" | "too-soon";

/** Starts the daily workflow through the owner's own gh login, unless a run is already going or queued. */
export async function triggerDailyRun(): Promise<RunState> {
  const run = promisify(execFile);
  try {
    const { stdout } = await run("gh", ["run", "list", "--repo", REPOSITORY, "--workflow", DAILY_WORKFLOW, "--limit", "5", "--json", "status"], { timeout: 20_000 });
    if ((JSON.parse(stdout) as Array<{ status: string }>).some((entry) => entry.status !== "completed")) return "busy";
    await run("gh", ["workflow", "run", DAILY_WORKFLOW, "--repo", REPOSITORY, "--ref", "main"], { timeout: 20_000 });
    return "started";
  } catch (error) {
    console.error(error);
    return "failed";
  }
}

/** A site can point its own name at 127.0.0.1, so the address alone does not make a request local. */
export function isLocalRequest(headers: IncomingMessage["headers"], port: number) {
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!headers.host || !allowed.includes(headers.host)) return false;
  return headers.origin === undefined || allowed.some((host) => headers.origin === `http://${host}`);
}

export function dashboardHandler(load: () => Promise<Dashboard>, render: (data: Dashboard) => string, port: number, now = () => Date.now(), trigger: () => Promise<RunState> = triggerDailyRun) {
  let data: Dashboard | null = null;
  let loadedAt = 0;
  let lastRun = -Infinity;
  let pending: Promise<Dashboard> | null = null;
  // Holds one copy, because every reload is charged to Neon's transfer limit.
  const refresh = () => (pending ??= load().then((fresh) => {
    data = fresh;
    loadedAt = now();
    return fresh;
  }).finally(() => { pending = null; }));

  return async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, body: string, headers: Record<string, string> = {}) => response.writeHead(status, { ...SECURITY, "content-type": "text/html; charset=utf-8", ...headers }).end(body);
    if (!isLocalRequest(request.headers, port)) return reply(403, "Refused: this page only answers on this machine.");
    try {
      const path = new URL(request.url ?? "/", "http://local").pathname;
      if (path.startsWith("/sports/") && request.method === "POST") {
        if (request.headers["content-type"]?.split(";")[0] !== "application/json") return reply(415, "Expected JSON");
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 16384) return reply(413, "Request too large");
          chunks.push(chunk);
        }
        let body: unknown;
        try { body = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { return reply(400, "Invalid JSON"); }
        const result = await sportsReply(path, body);
        return reply(result ? 200 : 400, JSON.stringify(result ?? { error: "Invalid or unavailable request" }), { "content-type": "application/json" });
      }
      if (path === "/refresh" && request.method === "POST") {
        if (now() - loadedAt >= MIN_REFRESH_MS) await refresh();
        return reply(303, "", { location: "/" });
      }
      if (path === "/run" && request.method === "POST") {
        const state = now() - lastRun < MIN_RUN_INTERVAL_MS ? "too-soon" : await trigger();
        if (state === "started") lastRun = now();
        return reply(303, "", { location: `/?run=${state}` });
      }
      if (path !== "/" || request.method !== "GET") return reply(404, "Not found.");
      return reply(200, render(data ?? await refresh()));
    } catch (error) {
      console.error(error);
      return reply(500, "The dashboard could not load. The terminal has the reason.");
    }
  };
}

export async function serveDashboard(sql: Sql, baselinePath: string, port = DASHBOARD_PORT) {
  const handler = dashboardHandler(() => loadDashboard(sql, baselinePath), (data) => renderDashboard(data, {
    scoresAction: "/sports/scores", matchesAction: "/sports/matches", matchAction: "/sports/match",
    leaguesAction: "/sports/leagues", teamAction: "/sports/team", newsAction: "/sports/news",
    liveAction: "/sports/live", broadcasters: loadBroadcasters(), coaches: loadCoaches(),
    v4: loadV4(data), v5: loadV5(data), weekly: loadWeekly(), review: loadReview(), myBets: loadMyBets(), books: loadBooks(), exchanges: loadExchanges(), usPredictions: loadUsPredictions(), footballPredictions: loadFootballPredictions(), valueRecord: loadValueRecord(), press: loadPress(), analyst: loadAnalyst(), usAnalyst: loadUsAnalyst() }), port);
  const server = createServer((request, response) => void handler(request, response));
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, LOOPBACK, resolve));
  console.info(`Dashboard: http://${LOOPBACK}:${port} (this machine only, read-only). Press Ctrl+C to stop.`);
  await new Promise<void>((resolve) => process.once("SIGINT", () => server.close(() => resolve())));
}
