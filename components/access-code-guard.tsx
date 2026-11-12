'use client';

import { useEffect, useState, ReactNode } from 'react';
import { AccessCodeModal } from '@/components/access-code-modal';
import { useSettingsStore } from '@/lib/store/settings';
import { useAccessRoleStore, type AccessRole } from '@/lib/store/access-role';

export function AccessCodeGuard({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<{
    enabled: boolean;
    authenticated: boolean;
    loading: boolean;
  }>({ enabled: false, authenticated: false, loading: true });
  const setSession = useAccessRoleStore((s) => s.setSession);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/access-code/status')
      .then((res) => res.json())
      .then(
        (data: {
          enabled: boolean;
          authenticated: boolean;
          role?: AccessRole | null;
          name?: string | null;
        }) => {
          if (!cancelled) {
            setStatus({
              enabled: data.enabled,
              authenticated: data.authenticated,
              loading: false,
            });
            setSession({ role: data.role ?? null, name: data.name ?? null });
            // The mount-time provider sync can run before the role is known.
            // Re-sync for learners so their voice follows the server's setup
            // (see learnerTtsOverride in lib/store/settings.ts).
            if (data.authenticated && data.role === 'learner') {
              void useSettingsStore.getState().fetchServerProviders();
            }
          }
        },
      )
      .catch(() => {
        if (!cancelled) {
          // Default to requiring auth on error — safer than silently disabling
          setStatus({ enabled: true, authenticated: false, loading: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [setSession]);

  const needsAuth = !status.loading && status.enabled && !status.authenticated;

  return (
    <>
      {needsAuth && (
        <AccessCodeModal
          open={true}
          onSuccess={(role, name) => {
            setStatus((s) => ({ ...s, authenticated: true }));
            setSession({ role, name: name ?? null });
            // ServerProvidersInit runs on mount, which on an ACCESS_CODE-gated
            // deployment is before any access cookie exists: the middleware
            // answers 401 and the store silently keeps its blank defaults.
            // Nothing re-fetches afterwards, so every server-configured
            // provider reads as unconfigured until a manual reload. Re-fetch
            // now that the request will be authorized.
            void useSettingsStore.getState().fetchServerProviders();
          }}
        />
      )}
      {children}
    </>
  );
}
