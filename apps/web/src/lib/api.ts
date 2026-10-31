import { createApiClient, type ApiError, type Query, toQueryString } from '@pg/shared';

const TOKEN_KEY = 'pg.token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* Storage can be blocked; the session then lasts only for this page. */
  }
}

let authErrorHandler: (error: ApiError) => void = () => {};
export const onAuthError = (fn: (error: ApiError) => void) => {
  authErrorHandler = fn;
};

export const api = createApiClient({
  baseUrl: `${import.meta.env.VITE_API_URL ?? ''}/api`,
  getToken,
  onAuthError: (error) => authErrorHandler(error),
});

async function fetchBlob(path: string, query?: Query) {
  const res = await fetch(`${api.baseUrl}${path}${toQueryString(query)}`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? 'Could not download this file');
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  return { blob: await res.blob(), filename: disposition.match(/filename="(.+?)"/)?.[1] ?? 'download' };
}

export async function download(path: string, query?: Query) {
  const { blob, filename } = await fetchBlob(path, query);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function openPdfForPrint(path: string) {
  const { blob } = await fetchBlob(path);
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (win) win.addEventListener('load', () => win.print());
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function shareFile(path: string, title: string) {
  const { blob, filename } = await fetchBlob(path);
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title });
    return true;
  }
  return false;
}

export async function fileObjectUrl(id: string) {
  const { blob } = await fetchBlob(`/files/${id}`);
  return { url: URL.createObjectURL(blob), type: blob.type };
}

export async function uploadFile(file: File, visibility: 'private' | 'tenant' = 'private'): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  form.append('visibility', visibility);
  const { file: saved } = await api.upload('/files', form);
  return saved.id;
}
