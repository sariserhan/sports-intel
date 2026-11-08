import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Sql } from "postgres";

import { loadDashboard, type Dashboard } from "./data.js";
import { LOGO_HOSTS } from "./logos.js";
import { renderDashboard } from "./page.js";

export const DASHBOARD_PORT = 4310;
const LOOPBACK = "127.0.0.1";
const MIN_REFRESH_MS = 60_000;
const SECURITY = {
  "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src ${LOGO_HOSTS.map((host) => `https://${host}`).join(" ")}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "cache-control": "no-store",
};

/** A site can point its own name at 127.0.0.1, so the address alone does not make a request local. */
export function isLocalRequest(headers: IncomingMessage["headers"], port: number) {
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!headers.host || !allowed.includes(headers.host)) return false;
  return headers.origin === undefined || allowed.some((host) => headers.origin === `http://${host}`);
}

export function dashboardHandler(load: () => Promise<Dashboard>, render: (data: Dashboard) => string, port: number, now = () => Date.now()) {
  let data: Dashboard | null = null;
  let loadedAt = 0;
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
      if (request.url === "/refresh" && request.method === "POST") {
        if (now() - loadedAt >= MIN_REFRESH_MS) await refresh();
        return reply(303, "", { location: "/" });
      }
      if (request.url !== "/" || request.method !== "GET") return reply(404, "Not found.");
      return reply(200, render(data ?? await refresh()));
    } catch (error) {
      console.error(error);
      return reply(500, "The dashboard could not load. The terminal has the reason.");
    }
  };
}

export async function serveDashboard(sql: Sql, baselinePath: string, port = DASHBOARD_PORT) {
  const handler = dashboardHandler(() => loadDashboard(sql, baselinePath), renderDashboard, port);
  const server = createServer((request, response) => void handler(request, response));
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, LOOPBACK, resolve));
  console.info(`Dashboard: http://${LOOPBACK}:${port} (this machine only, read-only). Press Ctrl+C to stop.`);
  await new Promise<void>((resolve) => process.once("SIGINT", () => server.close(() => resolve())));
}
