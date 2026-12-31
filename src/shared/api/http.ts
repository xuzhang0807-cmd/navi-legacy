/** /api/v1 的唯一请求入口。错误格式见 docs/architecture.md 第 4 节。 */
import { getLocale, translateErrorCode, type Locale, type MessageKey } from "@/shared/i18n";
import { SiteIconError } from "@/shared/lib/site-icons";

export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === "true";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function readError(status: number, body: unknown): ApiError {
  const error = body && typeof body === "object" && "error" in body ? (body as { error: unknown }).error : null;
  if (error && typeof error === "object") {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return new ApiError(
      status,
      typeof code === "string" && code ? code : `HTTP_${status}`,
      typeof message === "string" ? message : "",
    );
  }
  return new ApiError(status, `HTTP_${status}`, "");
}

declare global {
  interface Window {
    __naviPreload?: Record<string, Promise<Response>>;
  }
}

function takePreloadedResponse(path: string): Promise<Response> | null {
  if (DEMO_MODE || typeof window === "undefined") return null;
  const map = window.__naviPreload;
  if (!map || !Object.hasOwn(map, path)) return null;
  const pending = map[path];
  delete map[path];
  return pending;
}

export function discardPreloadedRequests(paths: readonly string[]): void {
  if (typeof window === "undefined") return;
  const map = window.__naviPreload;
  if (!map) return;
  for (const path of paths) {
    if (Object.hasOwn(map, path)) delete map[path];
  }
}

export async function request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
  if (DEMO_MODE) {
    const { handleDemoRequest } = await import("@/demo/server");
    return handleDemoRequest(method, path, body) as Promise<T>;
  }
  let response: Response;
  try {
    const preloaded = method === "GET" && body === undefined ? takePreloadedResponse(path) : null;
    response = await (preloaded ?? fetch(`/api/v1${path}`, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "网络连接失败，请检查网络后重试。");
  }
  if (response.status === 204) return undefined as T;
  let data: unknown = null;
  try { data = await response.json(); } catch { /* 非 JSON 响应按状态码处理 */ }
  if (!response.ok) throw readError(response.status, data);
  return data as T;
}

/**
 * 将接口或本地校验异常映射为指定语言文案。
 * 严格按错误码与状态码查找，不透传服务端中文 message 或未知原始异常文字。
 */
export function localizeError(
  locale: Locale,
  reason: unknown,
  fallbackKey: MessageKey = "error.generic",
): string {
  if (reason instanceof ApiError) {
    return translateErrorCode(locale, reason.code, reason.status || undefined, fallbackKey);
  }
  if (reason instanceof SiteIconError) {
    return translateErrorCode(locale, reason.code, undefined, fallbackKey);
  }
  if (reason && typeof reason === "object" && "code" in reason && typeof (reason as { code?: unknown }).code === "string") {
    return translateErrorCode(locale, (reason as { code: string }).code, undefined, fallbackKey);
  }
  return translateErrorCode(locale, undefined, undefined, fallbackKey);
}

/** 按当前界面语言翻译错误，默认读取 getLocale()。 */
export function errorMessage(reason: unknown, fallbackKey: MessageKey = "error.generic", locale: Locale = getLocale()): string {
  return localizeError(locale, reason, fallbackKey);
}

export function isUnauthorized(reason: unknown): boolean {
  return reason instanceof ApiError && reason.status === 401;
}
