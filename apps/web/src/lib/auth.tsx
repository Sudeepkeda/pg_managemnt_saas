import { ApiError, type Permission } from '@pg/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, onAuthError, setToken } from './api';

export interface Me {
  user: { id: string; role: 'super_admin' | 'owner' | 'staff' | 'student'; name: string; phone?: string; email?: string; permissions: string[]; staffRole?: string; passwordHash?: never };
  tenant: { id: string; businessName: string; plan: string; planPrice: number; expiresAt: string; state: string; daysLeft: number } | null;
  properties: { id: string; name: string }[];
  student: any | null;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  /** Set when the account is locked, so the app can explain why instead of showing a plain login form. */
  blocked: { code: string; message: string } | null;
  signIn: (result: Me & { token: string }) => void;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  clearBlocked: () => void;
  can: (permission: Permission) => boolean;
  /** The PG the owner is currently viewing. Empty means all of them. */
  propertyId: string;
  setPropertyId: (id: string) => void;
}

const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

const PROPERTY_KEY = 'pg.property';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(!!getToken());
  const [blocked, setBlocked] = useState<AuthState['blocked']>(null);
  const [propertyId, setPropertyIdState] = useState(() => {
    try {
      return localStorage.getItem(PROPERTY_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const client = useQueryClient();

  const refresh = useCallback(async () => {
    if (!getToken()) return;
    try {
      setMe(await api.get('/auth/me'));
    } catch (error) {
      if (error instanceof ApiError && error.status !== 0) setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    onAuthError((error) => {
      setToken(null);
      setMe(null);
      client.clear();
      if (error.code && error.status === 403) setBlocked({ code: error.code, message: error.message });
    });
    void refresh();
  }, [client, refresh]);

  const value = useMemo<AuthState>(() => ({
    me,
    loading,
    blocked,
    signIn: (result) => {
      const { token, ...rest } = result;
      setToken(token);
      setBlocked(null);
      client.clear();
      setMe(rest);
    },
    signOut: async () => {
      try {
        await api.post('/auth/logout');
      } catch {
        /* The local session is cleared either way. */
      }
      setToken(null);
      setMe(null);
      client.clear();
    },
    refresh,
    clearBlocked: () => setBlocked(null),
    can: (permission) => !!me && (me.user.role === 'owner' || (me.user.role === 'staff' && me.user.permissions.includes(permission))),
    // A stale saved choice falls back to "all" rather than asking for a PG this user can't see.
    propertyId: me?.properties.some((p) => p.id === propertyId) ? propertyId : '',
    setPropertyId: (id) => {
      setPropertyIdState(id);
      try {
        localStorage.setItem(PROPERTY_KEY, id);
      } catch {
        /* Only a convenience. */
      }
    },
  }), [me, loading, blocked, refresh, client, propertyId]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
