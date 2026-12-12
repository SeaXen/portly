import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { User } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { useToast } from './Toast';

interface UserManagementDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: any;
  readOnly?: boolean;
}

export function UserManagementDrawer({ isOpen, onClose, currentUser, readOnly = false }: UserManagementDrawerProps) {
  const effectiveReadOnly = readOnly || currentUser?.role === 'viewer';
  const { success, error } = useToast();
  const containerRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);
  const [activeTab, setActiveTab] = useState<'users' | 'audit'>('users');
  const [users, setUsers] = useState<User[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'viewer'>('viewer');
  const [creating, setCreating] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<User | null>(null);
  const [newPwVal, setNewPwVal] = useState('');

  const [totpEnabled, setTotpEnabled] = useState<boolean>(Boolean(currentUser?.totp_enabled));
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpPassword, setTotpPassword] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTab === 'users') {
        const uList = await api.listUsers();
        setUsers(uList);
      } else {
        const logs = await api.getAuditLogs(100);
        setAuditLogs(logs);
      }
    } catch (e: any) {
      error(e.message || 'Failed to load user management data');
    } finally {
      setLoading(false);
    }
  }, [activeTab, error]);

  useEffect(() => {
    if (isOpen) {
      void loadData();
    }
  }, [isOpen, loadData]);

  useEffect(() => {
    setTotpEnabled(Boolean(currentUser?.totp_enabled));
  }, [currentUser?.totp_enabled]);

  const handleStartTotpSetup = async () => {
    setTotpBusy(true);
    try {
      const res = await api.setupTotp();
      setTotpSetup(res);
      setTotpCode('');
      setTotpPassword('');
    } catch (e: any) {
      error(e.message || 'Failed to start 2FA setup');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleEnableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpCode.trim() || !totpPassword) {
      error('Enter your current password and the 6-digit authenticator code.');
      return;
    }
    setTotpBusy(true);
    try {
      await api.enableTotp({ code: totpCode.trim(), password: totpPassword });
      setTotpEnabled(true);
      setTotpSetup(null);
      setTotpCode('');
      setTotpPassword('');
      success('Two-factor authentication enabled.');
      void loadData();
    } catch (e: any) {
      error(e.message || 'Failed to enable 2FA');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpCode.trim() || !totpPassword) {
      error('Enter your current password and 2FA code to disable 2FA.');
      return;
    }
    setTotpBusy(true);
    try {
      await api.disableTotp({ password: totpPassword, code: totpCode.trim() });
      setTotpEnabled(false);
      setTotpCode('');
      setTotpPassword('');
      success('Two-factor authentication disabled.');
      void loadData();
    } catch (e: any) {
      error(e.message || 'Failed to disable 2FA');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim()) {
      error('Username is required.');
      return;
    }
    if (newPassword.length < 10) {
      error('Password must be at least 10 characters long.');
      return;
    }

    setCreating(true);
    try {
      await api.createUser({
        username: newUsername.trim(),
        password: newPassword,
        role: newRole,
      });
      success(`User '${newUsername}' created successfully.`);
      setNewUsername('');
      setNewPassword('');
      setNewRole('viewer');
      void loadData();
    } catch (e: any) {
      error(e.message || 'Failed to create user');
    } finally {
      setCreating(false);
    }
  };

  const handleRoleChange = async (userId: string, role: string) => {
    try {
      await api.updateUserRole(userId, role);
      success('User role updated.');
      void loadData();
    } catch (e: any) {
      error(e.message || 'Failed to update user role');
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteUser(deleteTarget.id);
      success(`User '${deleteTarget.username}' deleted.`);
      setDeleteTarget(null);
      void loadData();
    } catch (e: any) {
      error(e.message || 'Failed to delete user');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    if (newPwVal.length < 10) {
      error('Password must be at least 10 characters long.');
      return;
    }
    try {
      await api.updateUserPassword(passwordTarget.id, { new_password: newPwVal });
      success(`Password updated for '${passwordTarget.username}'.`);
      setPasswordTarget(null);
      setNewPwVal('');
    } catch (e: any) {
      error(e.message || 'Failed to update password');
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose}>
        <div
          ref={containerRef}
          className="drawer-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-mgmt-title"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="drawer-header">
            <div className="drawer-header-main">
              <h2 id="user-mgmt-title" className="drawer-title">
                Access &amp; Security
              </h2>
              <p className="drawer-subtitle">Manage users, roles, and audit trail</p>
            </div>
            <button
              type="button"
              className="btn-icon btn-sm"
              onClick={onClose}
              aria-label="Close user management drawer"
            >
              <Icon name="x" size={14} />
            </button>
          </div>

          <div className="tabs drawer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              className={`tab-btn${activeTab === 'users' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('users')}
            >
              Users ({users.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'audit'}
              className={`tab-btn${activeTab === 'audit' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('audit')}
            >
              Audit Logs
            </button>
          </div>

          <div className="drawer-body">
            {activeTab === 'users' ? (
              <>
                <div className="inspector-section">
                  <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-3)' }}>
                    Active Accounts
                  </h3>
                  {loading ? (
                    <div className="drawer-subtitle">Loading accounts…</div>
                  ) : (
                    <div className="user-list">
                      {users.map((u) => {
                        const isSelf =
                          currentUser &&
                          (currentUser.user_id === u.id || currentUser.username === u.username);
                        return (
                          <div key={u.id} className="user-row">
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                                <span style={{ fontWeight: 600, color: 'var(--text)' }}>
                                  {u.username}
                                </span>
                                {isSelf && <span className="badge badge-accent">You</span>}
                              </div>
                              <div className="drawer-subtitle mono-num">ID: {u.id}</div>
                            </div>

                            {!effectiveReadOnly && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                              <select
                                aria-label={`Role for ${u.username}`}
                                value={u.role}
                                onChange={(e) => handleRoleChange(u.id, e.target.value)}
                                disabled={isSelf}
                                className="select select-sm"
                                style={{ width: 'auto' }}
                              >
                                <option value="admin">Admin</option>
                                <option value="viewer">Viewer</option>
                              </select>

                              <button
                                type="button"
                                className="btn-secondary btn-xs"
                                onClick={() => {
                                  setPasswordTarget(u);
                                  setNewPwVal('');
                                }}
                                title="Change password"
                              >
                                Password
                              </button>

                              {!isSelf && (
                                <button
                                  type="button"
                                  className="btn-danger btn-xs"
                                  onClick={() => setDeleteTarget(u)}
                                  title="Delete user"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="inspector-section">
                  <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
                    Two-Factor Authentication (2FA)
                  </h3>
                  <p className="drawer-subtitle" style={{ marginBottom: 'var(--space-3)' }}>
                    {totpEnabled
                      ? '2FA is active on your account.'
                      : 'Protect your account with an authenticator app (TOTP).'}
                  </p>
                  {!totpEnabled && !totpSetup && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={totpBusy}
                      onClick={handleStartTotpSetup}
                    >
                      Set up 2FA
                    </button>
                  )}
                  {!totpEnabled && totpSetup && (
                    <form onSubmit={handleEnableTotp} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                      <div className="drawer-subtitle">
                        Add this secret key to your authenticator app: <code>{totpSetup.secret}</code>
                      </div>
                      <input
                        type="password"
                        className="input"
                        placeholder="Current password"
                        value={totpPassword}
                        onChange={(e) => setTotpPassword(e.target.value)}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        className="input"
                        placeholder="6-digit code"
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                      />
                      <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                        <button type="submit" className="btn-primary btn-sm" disabled={totpBusy}>
                          Verify & Enable 2FA
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => setTotpSetup(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                  {totpEnabled && (
                    <form onSubmit={handleDisableTotp} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                      <input
                        type="password"
                        className="input"
                        placeholder="Current password"
                        value={totpPassword}
                        onChange={(e) => setTotpPassword(e.target.value)}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        className="input"
                        placeholder="6-digit code"
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                      />
                      <button type="submit" className="btn-danger btn-sm" disabled={totpBusy}>
                        Disable 2FA
                      </button>
                    </form>
                  )}
                </div>

                {!effectiveReadOnly && (
                <div className="inspector-section">
                  <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-3)' }}>
                    Add New User
                  </h3>
                  <form
                    onSubmit={handleCreateUser}
                    style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
                  >
                    <div className="field-group">
                      <label htmlFor="new-user-name" className="field-label">
                        Username
                      </label>
                      <input
                        id="new-user-name"
                        aria-label="Username"
                        type="text"
                        name="new_username"
                        autoComplete="username"
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                        placeholder="e.g. dev_operator"
                        className="input"
                      />
                    </div>

                    <div className="field-group">
                      <label htmlFor="new-user-pass" className="field-label">
                        Password (min 10 characters)
                      </label>
                      <input
                        id="new-user-pass"
                        aria-label="Password (min 10 characters)"
                        type="password"
                        name="new_password"
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="input"
                      />
                    </div>

                    <div className="field-group">
                      <label htmlFor="new-user-role" className="field-label">
                        Role
                      </label>
                      <select
                        id="new-user-role"
                        aria-label="Role"
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as 'admin' | 'viewer')}
                        className="select"
                      >
                        <option value="viewer">Viewer (Read-only)</option>
                        <option value="admin">Administrator (Full mutations)</option>
                      </select>
                    </div>

                    <button type="submit" disabled={creating} className="btn-primary">
                      {creating ? 'Creating…' : 'Create Account'}
                    </button>
                  </form>
                </div>
                )}
              </>
            ) : (
              <div className="inspector-section">
                <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-3)' }}>
                  Audit Trail (Last 100 Events)
                </h3>
                {loading ? (
                  <div className="drawer-subtitle">Loading audit logs…</div>
                ) : auditLogs.length === 0 ? (
                  <div className="drawer-subtitle">No audit logs recorded yet.</div>
                ) : (
                  <div className="inspector-kv-list">
                    {auditLogs.map((log, idx) => {
                      const ts = log.ts ?? log.timestamp;
                      return (
                        <div key={log.id || idx} className="system-metric-card" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span className="badge badge-accent badge-mono">
                              {log.event_type || log.type}
                            </span>
                            <span className="activity-item-time mono-num">
                              {ts ? new Date(ts * 1000).toLocaleString() : ''}
                            </span>
                          </div>
                          <div className="activity-item-msg">{log.message}</div>
                          {log.actor && (
                            <div className="drawer-subtitle" style={{ color: 'var(--success)' }}>
                              Actor: {log.actor}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        title="Delete User Account"
        message={`Are you sure you want to delete user '${deleteTarget?.username}'? All their active sessions will be terminated.`}
        confirmLabel="Delete User"
        isDanger={true}
        onConfirm={handleDeleteUser}
        onCancel={() => setDeleteTarget(null)}
      />

      {passwordTarget && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPasswordTarget(null);
          }}
        >
          <div className="modal-content" role="dialog" aria-modal="true" style={{ maxWidth: 400 }}>
            <div className="modal-header">
              <h3 className="drawer-title">Change Password: {passwordTarget.username}</h3>
              <button
                type="button"
                className="btn-icon btn-sm"
                onClick={() => setPasswordTarget(null)}
                aria-label="Close"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div className="field-group">
                <label htmlFor="reset-pw-input" className="field-label">
                  New Password (min 10 chars)
                </label>
                <input
                  id="reset-pw-input"
                  aria-label="New Password (min 10 chars)"
                  type="password"
                  name="reset_password"
                  autoComplete="new-password"
                  value={newPwVal}
                  onChange={(e) => setNewPwVal(e.target.value)}
                  placeholder="••••••••••••"
                  autoFocus
                  className="input"
                />
              </div>
              <div className="modal-footer" style={{ padding: 0, borderTop: 'none' }}>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => setPasswordTarget(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-primary btn-sm">
                  Save Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
