/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { msw } from "msw/vite";
import { defineConfig, loadEnv } from "vite";
import { sharedVitestConfig } from "../../vitest.shared.ts";
import { themeInit } from "./vite/theme-init.ts";

type ProxyRequest = {
  getHeader(name: string): unknown;
  setHeader(name: string, value: string): void;
};
type ProxyResponse = { headers: Record<string, string | string[] | undefined> };
type Proxy = {
  on(event: "proxyReq" | "proxyReqWs", listener: (req: ProxyRequest) => void): void;
  on(event: "proxyRes", listener: (res: ProxyResponse) => void): void;
};

// A production API names its session cookie `__Host-lc_session` and marks it `Secure`, which a
// browser may refuse on `http://localhost` (Safari can). The proxy hands the browser a plain
// `lc_session` cookie instead and renames it back on the way to the API.
const HOSTED_COOKIE = "__Host-lc_session";
const LOCAL_COOKIE = "lc_session";

/**
 * Extra proxy options for a hosted API (`vite --mode hosted`, see docs/local-development.md).
 * `apiOrigin` is that API's `APP_ORIGIN`: its CSRF check accepts only that `Origin`, so the proxy
 * rewrites `http://localhost:5173` to it, sends the target's own host so TLS passes, and renames
 * the session cookie (above).
 * Without it, requests go through unchanged, as they do to a local API.
 */
function hostedProxy(apiOrigin: string | undefined) {
  if (apiOrigin === undefined || apiOrigin === "") {
    return {};
  }
  const rewrite = (req: ProxyRequest) => {
    if (req.getHeader("origin") !== undefined) {
      req.setHeader("origin", apiOrigin);
    }
    const cookie = req.getHeader("cookie");
    if (typeof cookie === "string") {
      req.setHeader(
        "cookie",
        cookie.replace(new RegExp(`(^|;\\s*)${LOCAL_COOKIE}=`), `$1${HOSTED_COOKIE}=`),
      );
    }
  };
  return {
    changeOrigin: true,
    configure: (proxy: Proxy) => {
      proxy.on("proxyReq", rewrite);
      proxy.on("proxyReqWs", rewrite);
      proxy.on("proxyRes", (res) => {
        const setCookie = res.headers["set-cookie"];
        if (setCookie === undefined) {
          return;
        }
        res.headers["set-cookie"] = (Array.isArray(setCookie) ? setCookie : [setCookie]).map(
          (line) =>
            line.startsWith(`${HOSTED_COOKIE}=`)
              ? `${LOCAL_COOKIE}=${line.slice(HOSTED_COOKIE.length + 1)}`.replace(/;\s*secure/i, "")
              : line,
        );
      });
    },
  };
}

// `vite --mode mock` serves the app against the in-browser mock API (src/mocks).
// `vite --mode hosted` proxies to the hosted API named in `.env.hosted` (git-ignored).
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), "LOOMCAST_"), ...process.env };
  // The API the dev server proxies to. The end-to-end tests point it at an API on a free port.
  const API_TARGET = env.LOOMCAST_API_URL ?? "http://127.0.0.1:8790";
  const hosted = hostedProxy(env.LOOMCAST_API_ORIGIN);
  return {
    plugins: [
      // Reads tsr.config.json; must run before the React plugin.
      tanstackRouter({ autoCodeSplitting: mode !== "test" }),
      react(),
      tailwindcss(),
      themeInit(),
      mode === "mock" && msw({ mode: "worker-only" }),
    ],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        // REST and the `/api/stream` server-sent events.
        "/api": { target: API_TARGET, changeOrigin: false, ...hosted },
        // MCP clients may use the web origin shown in Settings, as in production.
        "/mcp": { target: API_TARGET, changeOrigin: false, ...hosted },
        // The bridge, for a studio agent paired with the web origin (`--server http://localhost:5173`).
        "/bridge": { target: API_TARGET, changeOrigin: false, ws: true, ...hosted },
        // Reserved for WebSocket endpoints.
        "/live": { target: API_TARGET, ws: true, ...hosted },
      },
    },
    build: {
      sourcemap: true,
    },
    test: {
      ...sharedVitestConfig.test,
      environment: "jsdom",
      setupFiles: ["./test/setup.ts"],
      include: ["test/**/*.test.{ts,tsx}", "src/**/*.test.{ts,tsx}"],
      css: false,
    },
  };
});
