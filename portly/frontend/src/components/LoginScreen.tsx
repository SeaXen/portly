import React, { useState } from 'react';
import { api } from '../api';
import { BrandMark } from './BrandMark';
import '../styles/views.css';

interface LoginScreenProps {
  onLoginSuccess: (user: any) => void;
  oidcEnabled?: boolean;
  oidcProvider?: string;
}

export function LoginScreen({ onLoginSuccess, oidcEnabled = false, oidcProvider = 'SSO' }: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) {
      setError('Please enter both username and password.');
      return;
    }
    if (needsTotp && !totpCode.trim()) {
      setError('Please enter your 6-digit 2FA code.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await api.login({
        username,
        password,
        ...(needsTotp ? { totp_code: totpCode.trim() } : {}),
      });
      onLoginSuccess(res);
    } catch (err: any) {
      if (err?.code === 'TOTP_REQUIRED') {
        setNeedsTotp(true);
        setError('');
      } else {
        setError(err.message || 'Login failed. Please check your credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="sidebar-brand-mark">
            <BrandMark size={18} />
          </span>
          <div>
            <h1 className="auth-title">Portly Dashboard</h1>
            <p className="auth-subtitle">Sign in to manage ports and containers</p>
          </div>
        </div>

        {error && (
          <div role="alert" className="auth-error">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="field-group">
            <label htmlFor="login-username" className="field-label">
              Username
            </label>
            <input
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. admin"
              disabled={loading}
            />
          </div>

          <div className="field-group">
            <label htmlFor="login-password" className="field-label">
              Password
            </label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              disabled={loading}
            />
          </div>

          {needsTotp && (
            <div className="field-group">
              <label htmlFor="login-totp" className="field-label">
                Two-Factor Code
              </label>
              <input
                id="login-totp"
                name="totp_code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="input"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="6-digit authenticator code"
                autoFocus
                disabled={loading}
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className={`btn-primary${loading ? ' is-loading' : ''}`}
          >
            {loading ? 'Signing in…' : needsTotp ? 'Verify & Sign In' : 'Sign In'}
          </button>

          {oidcEnabled && (
            <a
              href="/api/auth/oidc/login"
              className="btn-secondary"
              style={{ textAlign: 'center', textDecoration: 'none' }}
            >
              Sign in with {oidcProvider}
            </a>
          )}
        </form>
      </div>
    </div>
  );
}
