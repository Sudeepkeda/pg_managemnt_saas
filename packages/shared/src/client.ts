/** Thin fetch wrapper used by both the web and mobile apps. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  getToken: () => string | null | Promise<string | null>;
  onAuthError?: (error: ApiError) => void;
}

export type Query = Record<string, string | number | boolean | null | undefined>;

export function toQueryString(query?: Query): string {
  if (!query) return '';
  const params = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return params.length ? `?${params.join('&')}` : '';
}

export function createApiClient(options: ApiClientOptions) {
  async function request<T = any>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
    const token = await options.getToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await fetch(`${options.baseUrl}${path}${toQueryString(query)}`, {
        method,
        headers,
        body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
    }

    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = new ApiError(res.status, data?.error ?? 'Something went wrong', data?.code, data?.fields);
      if (res.status === 401 || data?.code === 'SUBSCRIPTION_EXPIRED' || data?.code === 'ACCOUNT_INACTIVE' || data?.code === 'USER_INACTIVE') {
        options.onAuthError?.(error);
      }
      throw error;
    }
    return data as T;
  }

  return {
    baseUrl: options.baseUrl,
    getToken: options.getToken,
    get: <T = any>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
    post: <T = any>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
    patch: <T = any>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
    delete: <T = any>(path: string) => request<T>('DELETE', path),
    upload: <T = any>(path: string, form: FormData) => request<T>('POST', path, form),
  };
}
export type ApiClient = ReturnType<typeof createApiClient>;
