import React, { useState } from 'react';
import { api } from '../api';
import { BrandMark } from './BrandMark';
import '../styles/views.css';

interface SetupScreenProps {
  onSetupSuccess: (user: any) => void;
}

export function SetupScreen({ onSetupSuccess }: SetupScreenProps) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      setError('Username cannot be empty.');
      return;
    }
    if (password.length < 10) {
      setError('Password must be at least 10 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      const res = await api.setupAdmin({
        username: username.trim(),
        password,
        setup_token: setupToken.trim() || undefined,
      });
      onSetupSuccess(res);
    } catch (err: any) {
      setError(err.message || 'Setup failed. Please check your setup token or password.');
    } finally {
      setLoading(false);
    }
  };

  const isPasswordLongEnough = password.length >= 10;

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="sidebar-brand-mark">
            <BrandMark size={18} />
          </span>
          <div>
            <h1 className="auth-title">Welcome to Portly</h1>
            <p className="auth-subtitle">Create your primary administrator account</p>
          </div>
        </div>

        {error && (
          <div role="alert" className="auth-error">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="auth-form">
          <div className="field-group">
            <label htmlFor="setup-username" className="field-label">
              Admin Username
            </label>
            <input
              id="setup-username"
              name="username"
              type="text"
              autoComplete="username"
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              disabled={loading}
            />
          </div>

          <div className="field-group">
            <div className="auth-footer">
              <label htmlFor="setup-password" className="field-label">
                Password (min 10 characters)
              </label>
              <span
                className={`badge mono-num ${isPasswordLongEnough ? 'badge-success' : 'badge-neutral'}`}
              >
                {password.length}/10
              </span>
            </div>
            <input
              id="setup-password"
              name="password"
              type="password"
              autoComplete="new-password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              disabled={loading}
            />
            {password.length > 0 && !isPasswordLongEnough && (
              <span className="field-error">At least 10 characters required.</span>
            )}
          </div>

          <div className="field-group">
            <label htmlFor="setup-confirm-password" className="field-label">
              Confirm Password
            </label>
            <input
              id="setup-confirm-password"
              name="confirm_password"
              type="password"
              autoComplete="new-password"
              className="input"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="••••••••••••"
              disabled={loading}
            />
          </div>

          <div className="field-group">
            <div className="auth-footer">
              <label htmlFor="setup-token" className="field-label">
                Setup Token
              </label>
              <span className="field-hint">
                Single-use token printed to server stderr (PORTLY_SETUP_TOKEN)
              </span>
            </div>
            <input
              id="setup-token"
              name="setup_token"
              autoComplete="off"
              type="text"
              className="input mono"
              value={setupToken}
              onChange={(e) => setSetupToken(e.target.value)}
              placeholder="Paste token if prompted by server"
              disabled={loading}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className={`btn-primary${loading ? ' is-loading' : ''}`}
          >
            {loading ? 'Setting up…' : 'Create Admin Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
