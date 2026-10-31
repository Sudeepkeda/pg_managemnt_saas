import { ApiError, type Permission } from '@pg/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, loadToken, onAuthError, saveToken } from './api';

export interface Me {
  user: { id: string; role: 'super_admin' | 'owner' | 'staff' | 'student'; name: string; phone?: string; email?: string; permissions: string[]; staffRole?: string };
  tenant: { id: string; businessName: string; plan: string; planPrice: number; expiresAt: string; state: string; daysLeft: number } | null;
  properties: { id: string; name: string }[];
  student: any | null;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  blocked: string | null;
  signIn: (result: Me & { token: string }) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: Permission) => boolean;
  propertyId: string;
  setPropertyId: (id: string) => void;
}

const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [propertyId, setPropertyId] = useState('');
  const client = useQueryClient();

  const refresh = async () => {
    try {
      setMe(await api.get('/auth/me'));
    } catch (error) {
      // Offline keeps the saved session; only a refused session ends it, which onAuthError handles.
      if (error instanceof ApiError && error.status !== 0) setMe(null);
    }
  };

  useEffect(() => {
    onAuthError((error) => {
      void saveToken(null);
      setMe(null);
      client.clear();
      if (error.status === 403 && error.code) setBlocked(error.message);
    });
    loadToken()
      .then((token) => (token ? refresh() : undefined))
      .finally(() => setLoading(false));
    // Runs once at launch.
  }, []);

  const value = useMemo<AuthState>(() => ({
    me,
    loading,
    blocked,
    signIn: async ({ token, ...rest }) => {
      await saveToken(token);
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
      await saveToken(null);
      setMe(null);
      client.clear();
    },
    refresh,
    can: (permission) => !!me && (me.user.role === 'owner' || (me.user.role === 'staff' && me.user.permissions.includes(permission))),
    propertyId: me?.properties.some((p) => p.id === propertyId) ? propertyId : '',
    setPropertyId,
  }), [me, loading, blocked, propertyId]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
