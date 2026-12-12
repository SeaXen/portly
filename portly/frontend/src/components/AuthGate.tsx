import { Suspense, createContext, lazy, useContext, useEffect, useState, ReactNode } from 'react';
import { api } from '../api';
import { BrandMark } from './BrandMark';

const LoginScreen = lazy(() => import('./LoginScreen').then((m) => ({ default: m.LoginScreen })));
const SetupScreen = lazy(() => import('./SetupScreen').then((m) => ({ default: m.SetupScreen })));

interface AuthContextType {
  user: any;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthGate');
  }
  return ctx;
}

export function AuthGate({ children }: { children: (auth: AuthContextType) => ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [oidcProvider, setOidcProvider] = useState('SSO');

  const checkAuth = async () => {
    try {
      const res = await api.getAuthMe();
      setNeedsSetup(res.needs_setup);
      setAuthenticated(res.authenticated);
      setUser(res.user || null);
      setOidcEnabled(Boolean(res.oidc_enabled));
      if (res.oidc_provider) setOidcProvider(res.oidc_provider);
    } catch (e) {
      console.error('Error checking auth state:', e);
      setAuthenticated(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkAuth();

    const handleUnauthorized = () => {
      setAuthenticated(false);
      setUser(null);
    };

    window.addEventListener('portly:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('portly:unauthorized', handleUnauthorized);
  }, []);

  const logout = async () => {
    try {
      await api.logout();
    } catch {
      // Ignored
    } finally {
      setAuthenticated(false);
      setUser(null);
      await checkAuth();
    }
  };

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          background: 'var(--bg)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          color: 'var(--muted)',
          fontFamily: 'Inter, system-ui, sans-serif',
        }}
      >
        <div style={{ color: 'var(--accent)', animation: 'spin 1.5s linear infinite', display: 'inline-flex' }}>
          <BrandMark size={36} />
        </div>
        <div style={{ fontSize: 14 }}>Connecting to Portly…</div>
      </div>
    );
  }

  if (needsSetup) {
    return (
      <Suspense fallback={null}>
        <SetupScreen
          onSetupSuccess={async (newUser) => {
            setUser(newUser);
            setNeedsSetup(false);
            setAuthenticated(true);
            await checkAuth();
          }}
        />
      </Suspense>
    );
  }

  if (!authenticated) {
    return (
      <Suspense fallback={null}>
        <LoginScreen
          oidcEnabled={oidcEnabled}
          oidcProvider={oidcProvider}
          onLoginSuccess={async (loggedUser) => {
            setUser(loggedUser);
            setAuthenticated(true);
            await checkAuth();
          }}
        />
      </Suspense>
    );
  }

  const authValue: AuthContextType = {
    user,
    logout,
    refreshAuth: checkAuth,
  };

  return <AuthContext.Provider value={authValue}>{children(authValue)}</AuthContext.Provider>;
}
