/**
 * HTTP that works in Capacitor Android WebView.
 * Browser fetch to third-party APIs fails CORS; CapacitorHttp uses the native stack.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";

export type NativeAwareInit = RequestInit & {
  /** When true, skip CapacitorHttp even on native (rare). */
  forceBrowserFetch?: boolean;
};

function headersToRecord(headers?: HeadersInit): Record<string, string> {
  if (!headers) return {};
  if (headers instanceof Headers) {
    const out: Record<string, string> = {};
    headers.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  return { ...headers };
}

/** Native (Android) HTTP timeouts, ms. readTimeout resets whenever data arrives. */
export const NATIVE_CONNECT_TIMEOUT_MS = 10000;
export const NATIVE_READ_TIMEOUT_MS = 20000;

/**
 * fetch()-compatible helper. On Capacitor native platforms uses CapacitorHttp
 * so requests bypass WebView CORS. Elsewhere uses global fetch.
 */
export async function nativeAwareFetch(
  url: string,
  init: NativeAwareInit = {}
): Promise<Response> {
  const { forceBrowserFetch, ...rest } = init;
  const useNative =
    !forceBrowserFetch &&
    typeof Capacitor !== "undefined" &&
    Capacitor.isNativePlatform?.();

  if (!useNative) {
    const proxied = proxiedUrl(url);
    if (proxied) {
      // Same-origin PHP proxy (static web build). Browsers drop User-Agent/Referer,
      // the proxy sets them server-side; only forward the RapidAPI key header.
      const h = headersToRecord(rest.headers);
      const fwd: Record<string, string> = { Accept: h.Accept || h.accept || "*/*" };
      const key = h["x-rapidapi-key"] || h["X-RapidAPI-Key"];
      if (key && key !== SERVER_KEY_SENTINEL) fwd["x-rapidapi-key"] = key;
      return fetch(proxied, { method: "GET", headers: fwd, cache: "no-store", signal: rest.signal });
    }
    return fetch(url, rest);
  }

  const method = (rest.method || "GET").toUpperCase();
  const headers = headersToRecord(rest.headers);
  let data: string | undefined;
  if (rest.body != null) {
    data = typeof rest.body === "string" ? rest.body : String(rest.body);
  }

  // Native timeouts: CapacitorHttp ignores AbortSignal, and Android's default is no timeout,
  // so a stalled connection would otherwise hang the whole briefing.
  const result = await CapacitorHttp.request({
    url,
    method,
    headers,
    data,
    responseType: "text",
    connectTimeout: NATIVE_CONNECT_TIMEOUT_MS,
    readTimeout: NATIVE_READ_TIMEOUT_MS,
  });

  const body =
    typeof result.data === "string"
      ? result.data
      : result.data == null
        ? ""
        : JSON.stringify(result.data);

  return new Response(body, {
    status: result.status,
    headers: result.headers || {},
  });
}

/**
 * Static web build (wx.empressaero.com): NEXT_PUBLIC_PROXY_BASE (e.g. "/api") routes
 * third-party GETs through same-origin PHP (`${base}/proxy.php?u=…`). Empty on APK/server.
 */
export function proxyBase(): string {
  return (process.env.NEXT_PUBLIC_PROXY_BASE || "").replace(/\/+$/, "");
}

/** Placeholder key: lets the web build call SkyLink; proxy.php injects its server-side key. */
export const SERVER_KEY_SENTINEL = "server";

function proxiedUrl(url: string): string | null {
  const base = proxyBase();
  if (!base || !/^https?:\/\//i.test(url)) return null;
  return `${base}/proxy.php?u=${encodeURIComponent(url)}`;
}

export function isNativeApp(): boolean {
  try {
    return typeof Capacitor !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Client briefing when static-export flag OR Capacitor native. */
export function shouldUseClientBriefing(): boolean {
  // Build-time flag (Capacitor static export) — safe during SSG
  if (process.env.NEXT_PUBLIC_CLIENT_BRIEFING === "1") return true;
  if (typeof window === "undefined") return false;
  return isNativeApp();
}
