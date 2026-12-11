import { useCallback, useEffect, useState } from 'react';

const APP_ROUTE_PREFIX = '/app/';

export function parseAppIdFromPath(pathname: string): string | null {
  if (!pathname.startsWith(APP_ROUTE_PREFIX)) return null;
  const raw = pathname.slice(APP_ROUTE_PREFIX.length);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function useAppRoute() {
  const [appId, setAppId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : parseAppIdFromPath(window.location.pathname),
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setAppId(parseAppIdFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const open = useCallback((id: string) => {
    const targetPath = `${APP_ROUTE_PREFIX}${encodeURIComponent(id)}`;
    if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({ portlyApp: id }, '', targetPath);
    }
    setAppId(id);
  }, []);

  const close = useCallback(() => {
    if (typeof window !== 'undefined') {
      const st = window.history.state as { portlyApp?: string } | null;
      if (st && st.portlyApp) {
        window.history.back();
        return;
      }
      if (window.location.pathname.startsWith(APP_ROUTE_PREFIX)) {
        window.history.replaceState({}, '', '/');
      }
    }
    setAppId(null);
  }, []);

  return { appId, open, close };
}
