export type Issue = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues: Issue[] = [],
  ) {
    super(message);
  }
}

/**
 * Session-expiry signal. A 401 from the signed-in user API (/api/me…) means the session cookie is gone or
 * expired. Listeners (AuthProvider) then clear the user so RequireUser redirects to /login.
 *
 * The auth generation is bumped on every login/logout. A 401 from a request that started before the latest
 * login/logout is stale and is ignored; otherwise a slow pre-login request could sign the user out again.
 * Admin (/api/admin, Basic auth) and /api/auth/login 401s never trigger this.
 */
let authGeneration = 0;
const sessionExpiredListeners = new Set<() => void>();

export const getAuthGeneration = () => authGeneration;
export const bumpAuthGeneration = () => {
  authGeneration++;
};
export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}
const isUserSessionPath = (path: string) => /^\/api\/me(\/|\?|$)/.test(path);

/** JSON fetch wrapper. Throws ApiError with the server's { error, issues } on non-2xx. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const startedAt = authGeneration;
  const hasBody = init.body !== undefined;
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: hasBody ? { 'content-type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && isUserSessionPath(path) && startedAt === authGeneration) {
    sessionExpiredListeners.forEach((listener) => listener());
  }
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText, data.issues ?? []);
  return data as T;
}

export const issueFor = (err: unknown, field: string) =>
  err instanceof ApiError ? err.issues.find((i) => i.path === field)?.message : undefined;
