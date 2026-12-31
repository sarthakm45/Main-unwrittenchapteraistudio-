// Tokens stay strictly in JS memory (never written to localStorage or sessionStorage).
let adminBearerToken: string | null = null;
let visitorBearerToken: string | null = null;

export function setAdminBearerToken(token: string | null) {
  adminBearerToken = token;
}

export function setVisitorBearerToken(token: string | null) {
  visitorBearerToken = token;
}

export class ApiError extends Error {
  status: number;
  state?: string;
  constructor(message: string, status: number, state?: string) {
    super(message);
    this.status = status;
    this.state = state;
  }
}

async function request<T>(
  url: string,
  options: RequestInit = {},
  scope: "visitor" | "admin" | "none" = "none",
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("X-Requested-With", "OurUnwrittenChapter");
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (scope === "admin" && adminBearerToken) {
    headers.set("Authorization", `Bearer ${adminBearerToken}`);
  }
  if (scope === "visitor" && visitorBearerToken) {
    headers.set("Authorization", `Bearer ${visitorBearerToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: "include",
  });

  const isJson = res.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const message = (data && typeof data.error === "string" && data.error) || `Request failed (${res.status}).`;
    throw new ApiError(message, res.status, data?.state);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string, scope: "visitor" | "admin" | "none" = "none") =>
    request<T>(url, { method: "GET" }, scope),
  getText: async (url: string, scope: "visitor" | "admin" | "none" = "none"): Promise<string> => {
    const headers = new Headers();
    headers.set("X-Requested-With", "OurUnwrittenChapter");
    if (scope === "admin" && adminBearerToken) {
      headers.set("Authorization", `Bearer ${adminBearerToken}`);
    }
    if (scope === "visitor" && visitorBearerToken) {
      headers.set("Authorization", `Bearer ${visitorBearerToken}`);
    }
    const res = await fetch(url, {
      method: "GET",
      headers,
      credentials: "include",
    });
    const text = await res.text();
    if (!res.ok) {
      throw new ApiError(text && text.length < 300 ? text : `Request failed (${res.status}).`, res.status);
    }
    return text;
  },
  post: <T>(url: string, body?: unknown, scope: "visitor" | "admin" | "none" = "none") =>
    request<T>(url, { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined }, scope),
  put: <T>(url: string, body?: unknown, scope: "visitor" | "admin" | "none" = "none") =>
    request<T>(url, { method: "PUT", body: body !== undefined ? JSON.stringify(body) : undefined }, scope),
  patch: <T>(url: string, body?: unknown, scope: "visitor" | "admin" | "none" = "none") =>
    request<T>(url, { method: "PATCH", body: body !== undefined ? JSON.stringify(body) : undefined }, scope),
  del: <T>(url: string, scope: "visitor" | "admin" | "none" = "none") =>
    request<T>(url, { method: "DELETE" }, scope),
  uploadWithProgress: <T>(
    url: string,
    formData: FormData,
    onProgress: (pct: number) => void,
    scope: "admin" = "admin",
  ): { promise: Promise<T>; abort: () => void } => {
    const xhr = new XMLHttpRequest();
    const promise = new Promise<T>((resolve, reject) => {
      xhr.open("POST", url, true);
      xhr.withCredentials = true;
      xhr.setRequestHeader("X-Requested-With", "OurUnwrittenChapter");
      if (scope === "admin" && adminBearerToken) {
        xhr.setRequestHeader("Authorization", `Bearer ${adminBearerToken}`);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) onProgress(Math.round((ev.loaded / ev.total) * 100));
      };
      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300) resolve(parsed as T);
          else reject(new ApiError(parsed?.error || `Upload failed (${xhr.status})`, xhr.status));
        } catch {
          reject(new ApiError(`Upload failed (${xhr.status})`, xhr.status));
        }
      };
      xhr.onerror = () => reject(new ApiError("Network interruption during upload.", 0));
      xhr.onabort = () => reject(new ApiError("Upload cancelled.", 0));
      xhr.send(formData);
    });
    return { promise, abort: () => xhr.abort() };
  },
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatSeconds(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—";
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
