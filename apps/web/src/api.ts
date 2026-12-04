export type UserRole =
  | 'CANDIDATE'
  | 'ADMIN'
  | 'SUBJECT_EXPERT'
  | 'REVIEWER'
  | 'DEPARTMENT'
  | 'HUB';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  dob?: string;
  role: UserRole;
  departmentId?: string | null;
  hubId?: string | null;
}

export interface ApiResult<T> {
  data?: T;
  error?: string;
  traceId?: string;
}

const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.token) {
    headers['authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const traceId = res.headers.get('x-trace-id') || undefined;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      typeof json?.error === 'string'
        ? json.error
        : json?.error
          ? JSON.stringify(json.error)
          : `Request failed (${res.status})`;
    return { error: errMsg, traceId: json?.traceId || traceId };
  }
  return { data: json as T, traceId: json?.traceId || traceId };
}
