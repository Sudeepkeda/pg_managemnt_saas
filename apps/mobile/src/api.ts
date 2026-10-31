import { createApiClient, toQueryString, type ApiError, type Query } from '@pg/shared';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

const TOKEN_KEY = 'pg.token';
let token: string | null = null;

/** The dev server's own address lets a phone on the same Wi-Fi reach the API running on your computer. */
function defaultApiUrl() {
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (Platform.OS === 'web' || !host) return 'http://localhost:4000';
  return `http://${host}:4000`;
}

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? defaultApiUrl();

export async function loadToken() {
  try {
    token = Platform.OS === 'web' ? localStorage.getItem(TOKEN_KEY) : await SecureStore.getItemAsync(TOKEN_KEY);
  } catch {
    token = null;
  }
  return token;
}

export async function saveToken(next: string | null) {
  token = next;
  try {
    if (Platform.OS === 'web') {
      if (next) localStorage.setItem(TOKEN_KEY, next);
      else localStorage.removeItem(TOKEN_KEY);
    } else if (next) await SecureStore.setItemAsync(TOKEN_KEY, next);
    else await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    /* The session then lasts only until the app closes. */
  }
}

export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

let authErrorHandler: (error: ApiError) => void = () => {};
export const onAuthError = (fn: (error: ApiError) => void) => {
  authErrorHandler = fn;
};

export const api = createApiClient({
  baseUrl: `${API_URL}/api`,
  getToken: () => token,
  onAuthError: (error) => authErrorHandler(error),
});

export const fileUrl = (id: string) => `${api.baseUrl}/files/${id}`;

/** Downloads an authenticated file (PDF, Excel, CSV) and opens the system share sheet. */
export async function downloadAndShare(path: string, filename: string, query?: Query) {
  const url = `${api.baseUrl}${path}${toQueryString(query)}`;
  if (Platform.OS === 'web') {
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) throw new Error('Could not download this file');
    const blobUrl = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    a.click();
    return;
  }
  const target = new File(Paths.cache, filename);
  if (target.exists) target.delete();
  const saved = await File.downloadFileAsync(url, target, { headers: authHeaders() });
  await Sharing.shareAsync(saved.uri);
}

export async function pickAndUpload(visibility: 'private' | 'tenant' = 'private'): Promise<{ id: string; uri: string } | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error('Allow access to your photos to upload a file');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const form = new FormData();
  const name = asset.fileName ?? 'upload.jpg';
  if (Platform.OS === 'web') {
    form.append('file', await (await fetch(asset.uri)).blob(), name);
  } else {
    form.append('file', { uri: asset.uri, name, type: asset.mimeType ?? 'image/jpeg' } as unknown as Blob);
  }
  form.append('visibility', visibility);
  const { file } = await api.upload('/files', form);
  return { id: file.id, uri: asset.uri };
}
