// fetch() for the API: JSON in and out, and a readable error when it fails.

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public field?: string,
  ) {
    super(message);
  }
}

const extraHeaders: Record<string, string> = {};

/** Headers every request carries (the client page's "view as client"). */
export function setApiHeader(name: string, value: string) {
  extraHeaders[name] = value;
}

export async function api<T = unknown>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const init: RequestInit = { method: options.method ?? (options.body !== undefined ? "POST" : "GET"), headers: { ...extraHeaders }, credentials: "same-origin" };
  if (options.body !== undefined) {
    (init.headers as Record<string, string>)["content-type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError("Couldn't reach the server. Check your connection and try again.", 0);
  }
  const data = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string; field?: string };
  if (!response.ok) throw new ApiError(data.error || `Something went wrong (${response.status}).`, response.status, data.code, data.field);
  return data;
}
