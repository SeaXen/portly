import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { LayoutId } from '../layouts/types';
import { THEMES, type ThemeSetting } from '../theme/themes';
import type { Category, Rule } from '../types';
import { AppearanceSettings, type AppearancePatch } from './AppearanceSettings';
import { Icon } from './Icon';
import { useToast } from './Toast';

export type Theme = ThemeSetting;

interface CustomizeDrawerProps {
  onClose: () => void;
  layout?: LayoutId;
  onChangeLayout?: (layout: LayoutId) => void;
  showSystemPorts?: boolean;
  onChangeShowSystemPorts?: (show: boolean) => void;
  onChangeAppearance?: (patch: AppearancePatch) => void;
  viewType: 'table' | 'grid' | 'list' | 'board';
  onChangeViewType: (vt: 'table' | 'grid' | 'list' | 'board') => void;
  defaultNav?: string;
  onChangeDefaultNav?: (nav: string) => void;
  theme: Theme;
  onChangeTheme: (t: Theme) => void;
  density: 'compact' | 'comfy';
  onChangeDensity: (d: 'compact' | 'comfy') => void;
  groupBy: string;
  onChangeGroupBy: (g: string) => void;
  sortBy: string;
  onChangeSortBy: (s: string) => void;
  categories: Category[];
  rules: Rule[];
  onRulesUpdated: () => void;
  accent: string;
  onChangeAccent: (color: string) => void;
  visibleFields: Record<string, boolean>;
  onToggleField: (field: string) => void;
  readOnly?: boolean;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hexA: string, hexB: string): number {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return 4.5;
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function mixHex(hexA: string, hexB: string, weightA: number): string {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return hexA;
  const w = Math.max(0, Math.min(1, weightA));
  const rgb = a.map((c, i) => Math.round(c * w + b[i] * (1 - w)));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export const CustomizeDrawer: React.FC<CustomizeDrawerProps> = ({
  onClose,
  layout = 'd',
  onChangeLayout,
  showSystemPorts = false,
  onChangeShowSystemPorts,
  onChangeAppearance,
  viewType,
  onChangeViewType,
  defaultNav = 'home',
  onChangeDefaultNav,
  theme,
  onChangeTheme,
  density,
  onChangeDensity,
  groupBy,
  onChangeGroupBy,
  sortBy,
  onChangeSortBy,
  categories,
  rules,
  onRulesUpdated,
  accent,
  onChangeAccent,
  visibleFields,
  onToggleField,
  readOnly = false,
}) => {
  const { error } = useToast();
  const containerRef = useFocusTrap<HTMLDivElement>(true, onClose);
  const [showAddRule, setShowAddRule] = useState(false);
  const [newRuleField, setNewRuleField] = useState('image');
  const [newRuleOp, setNewRuleOp] = useState('contains');
  const [newRuleVal, setNewRuleVal] = useState('');
  const [newRuleCat, setNewRuleCat] = useState('development');

  const [webhookEnabled, setWebhookEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookType, setWebhookType] = useState('generic');
  const [webhookEvents, setWebhookEvents] = useState(
    'port_opened,port_closed,container_state,port_conflict',
  );
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookFeedback, setWebhookFeedback] = useState<string | null>(null);
  const [smtpEnabled, setSmtpEnabled] = useState(false);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpTo, setSmtpTo] = useState('');
  const [smtpTls, setSmtpTls] = useState(true);
  const [testingEmail, setTestingEmail] = useState(false);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState('22:00');
  const [quietEnd, setQuietEnd] = useState('07:00');
  const [mutedApps, setMutedApps] = useState('');
  const [extraSysPorts, setExtraSysPorts] = useState('');
  const [dataFeedback, setDataFeedback] = useState<string | null>(null);
  const [scheduledBackups, setScheduledBackups] = useState<Array<{ name: string; size_bytes: number; mtime: number }>>([]);
  const [backupInterval, setBackupInterval] = useState('0');
  const { success } = useToast();

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        if (s.webhook_enabled !== undefined) {
          setWebhookEnabled(s.webhook_enabled.toLowerCase() === 'true');
        }
        if (s.webhook_url) setWebhookUrl(s.webhook_url);
        if (s.webhook_type) setWebhookType(s.webhook_type);
        if (s.webhook_events) setWebhookEvents(s.webhook_events);
        if (s.smtp_enabled !== undefined) setSmtpEnabled(s.smtp_enabled.toLowerCase() === 'true');
        if (s.smtp_host) setSmtpHost(s.smtp_host);
        if (s.smtp_port) setSmtpPort(s.smtp_port);
        if (s.smtp_user) setSmtpUser(s.smtp_user);
        if (s.smtp_password) setSmtpPassword(s.smtp_password);
        if (s.smtp_to) setSmtpTo(s.smtp_to);
        if (s.smtp_tls !== undefined) setSmtpTls(s.smtp_tls.toLowerCase() === 'true');
        if (s.quiet_hours_enabled !== undefined) setQuietEnabled(s.quiet_hours_enabled.toLowerCase() === 'true');
        if (s.quiet_hours_start) setQuietStart(s.quiet_hours_start);
        if (s.quiet_hours_end) setQuietEnd(s.quiet_hours_end);
        if (s.alerts_muted_apps !== undefined) setMutedApps(s.alerts_muted_apps);
        if (s.system_ports_extra !== undefined) setExtraSysPorts(s.system_ports_extra);
      })
      .catch(() => {});
    if (!readOnly && typeof api.listScheduledBackups === 'function') {
      api
        .listScheduledBackups()
        .then((res) => {
          setScheduledBackups(res.files || []);
          setBackupInterval(res.interval_hours || '0');
        })
        .catch(() => {});
    }
  }, [readOnly]);

  const handleSaveExtraSystemPorts = async () => {
    if (readOnly) return;
    try {
      await api.updateSettings({ system_ports_extra: extraSysPorts.trim() });
      success('Extra system ports updated.');
    } catch (e: any) {
      error(`Failed to update system ports: ${e.message}`);
    }
  };

  const handleExportJson = async () => {
    try {
      const res = await fetch(api.exportUrl('json'), { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'portly-backup.json';
      a.click();
      URL.revokeObjectURL(url);
      setDataFeedback('Configuration backup exported.');
    } catch (e: any) {
      error(`Export failed: ${e.message}`);
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || readOnly) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await api.importBackup(parsed);
      setDataFeedback('Configuration imported successfully.');
      success('Configuration imported.');
      onRulesUpdated();
    } catch (err: any) {
      error(`Import failed: ${err?.message || 'Invalid JSON'}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveWebhook = async () => {
    if (readOnly) return;
    try {
      await api.updateSettings({
        webhook_enabled: String(webhookEnabled),
        webhook_url: webhookUrl,
        webhook_type: webhookType,
        webhook_events: webhookEvents,
        smtp_enabled: String(smtpEnabled),
        smtp_host: smtpHost.trim(),
        smtp_port: smtpPort.trim() || '587',
        smtp_user: smtpUser.trim(),
        ...(smtpPassword && smtpPassword !== '********' ? { smtp_password: smtpPassword } : {}),
        smtp_to: smtpTo.trim(),
        smtp_tls: String(smtpTls),
        quiet_hours_enabled: String(quietEnabled),
        quiet_hours_start: quietStart,
        quiet_hours_end: quietEnd,
        alerts_muted_apps: mutedApps.trim(),
      });
      setWebhookFeedback('Alert settings saved successfully!');
      setTimeout(() => setWebhookFeedback(null), 3500);
    } catch (e: any) {
      setWebhookFeedback(`Save error: ${e.message}`);
    }
  };

  const handleTestEmail = async () => {
    if (readOnly) return;
    setTestingEmail(true);
    setWebhookFeedback(null);
    try {
      const res = await api.testEmailAlert({
        smtp_host: smtpHost.trim(),
        smtp_port: smtpPort.trim() || '587',
        smtp_user: smtpUser.trim(),
        smtp_password: smtpPassword,
        smtp_to: smtpTo.trim(),
        smtp_tls: smtpTls,
      });
      setWebhookFeedback(res.message || 'Test email sent!');
    } catch (e: any) {
      setWebhookFeedback(`Email test error: ${e.message}`);
    } finally {
      setTestingEmail(false);
    }
  };

  const handleTestWebhook = async () => {
    if (readOnly) return;
    if (!webhookUrl) {
      setWebhookFeedback('Please enter a Webhook URL first.');
      return;
    }
    setTestingWebhook(true);
    try {
      const res = await api.testWebhook({ url: webhookUrl, type: webhookType });
      setWebhookFeedback(`Test sent successfully: ${res.message}`);
    } catch (e: any) {
      setWebhookFeedback(`Test failed: ${e.message}`);
    } finally {
      setTestingWebhook(false);
      setTimeout(() => setWebhookFeedback(null), 4500);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !newRuleVal.trim()) return;
    try {
      await api.saveRule({
        category_id: newRuleCat,
        field: newRuleField,
        operator: newRuleOp,
        value: newRuleVal.trim(),
        priority: 10,
      });
      setShowAddRule(false);
      setNewRuleVal('');
      onRulesUpdated();
    } catch (err: any) {
      error(`Error saving rule: ${err.message}`);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (readOnly) return;
    try {
      await api.deleteRule(ruleId);
      onRulesUpdated();
    } catch {
      // Ignored
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div
        ref={containerRef}
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customize-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div className="drawer-header-main">
            <h2 id="customize-drawer-title" className="drawer-title">
              Customize Dashboard
            </h2>
            <div className="drawer-subtitle">Appearance, layout defaults, rules &amp; alerts</div>
          </div>
          <button
            type="button"
            className="btn-icon btn-sm"
            onClick={onClose}
            aria-label="Close drawer"
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        <div className="drawer-body">
          {/* Appearance: Layout, Theme, Accent, System Ports */}
          <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
            Appearance
          </h3>
          <AppearanceSettings
            layout={layout}
            theme={theme}
            accent={accent}
            showSystemPorts={showSystemPorts}
            readOnly={readOnly}
            onChange={(patch) => {
              if (onChangeAppearance) {
                onChangeAppearance(patch);
                return;
              }
              if (patch.layout !== undefined) onChangeLayout?.(patch.layout);
              if (patch.theme !== undefined) onChangeTheme(patch.theme);
              if (patch.accent !== undefined) onChangeAccent(patch.accent);
              if (patch.show_system_ports !== undefined) onChangeShowSystemPorts?.(patch.show_system_ports);
            }}
          />

          <div className="customize-section" style={{ paddingTop: 0 }}>
            {(() => {
              const resolvedMode =
                theme === 'system'
                  ? (typeof window.matchMedia === 'function' &&
                      window.matchMedia('(prefers-color-scheme: dark)').matches
                      ? 'dark'
                      : 'light')
                  : theme;
              const def = THEMES.find((t) => t.id === resolvedMode);
              const surfaceHex = def ? def.swatch[1] : '#131620';
              const isLightScheme = def?.scheme === 'light';
              const effectiveAccent = isLightScheme ? mixHex(accent, '#0F172A', 0.72) : accent;
              const ratio = contrastRatio(effectiveAccent, surfaceHex);
              const aaPass = ratio >= 4.5;
              return (
                <div
                  className="system-metric-card"
                  aria-label="Live accent contrast preview"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 'var(--space-2)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <span className="btn-primary btn-xs" style={{ pointerEvents: 'none' }}>
                      Primary
                    </span>
                    <span className="badge badge-accent">Badge</span>
                  </div>
                  <span className={`badge badge-mono ${aaPass ? 'badge-success' : 'badge-warning'}`}>
                    {ratio.toFixed(1)}:1 {aaPass ? 'AA Pass' : 'Large / Border'}
                  </span>
                </div>
              );
            })()}
          </div>

          {/* Layout & Navigation Defaults */}
          <div className="customize-section">
            <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Discovery
            </h3>
            <div className="field-group" style={{ marginBottom: 'var(--space-3)' }}>
              <label htmlFor="custom-extra-sysports" className="field-label">
                Extra System Ports (comma-separated)
              </label>
              <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                <input
                  id="custom-extra-sysports"
                  type="text"
                  className="input mono"
                  value={extraSysPorts}
                  disabled={readOnly}
                  placeholder="e.g. 2222, 3306"
                  onChange={(e) => setExtraSysPorts(e.target.value)}
                />
                {!readOnly && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => void handleSaveExtraSystemPorts()}
                  >
                    Save
                  </button>
                )}
              </div>
            </div>
            {onChangeDefaultNav && (
              <div className="field-group" style={{ marginBottom: 'var(--space-3)' }}>
                <label htmlFor="custom-default-nav" className="field-label">
                  Default Landing Page
                </label>
                <select
                  id="custom-default-nav"
                  name="defaultNav"
                  value={defaultNav}
                  onChange={(e) => onChangeDefaultNav(e.target.value)}
                  className="select"
                >
                  <option value="home">Home (Launcher)</option>
                  <option value="services">Services</option>
                  <option value="stacks">Compose Stacks</option>
                  <option value="conflicts">Conflicts &amp; Reservations</option>
                  <option value="activity">Activity Log</option>
                </select>
              </div>
            )}

            <div className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Services View
            </div>
            <div className="segmented" style={{ marginBottom: 'var(--space-3)' }}>
              {(['table', 'grid', 'list', 'board'] as const).map((vt) => (
                <button
                  key={vt}
                  type="button"
                  className={`segmented-btn${viewType === vt ? ' is-active' : ''}`}
                  onClick={() => onChangeViewType(vt)}
                  style={{ textTransform: 'capitalize' }}
                >
                  {vt}
                </button>
              ))}
            </div>

            <div className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Density
            </div>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn${density === 'compact' ? ' is-active' : ''}`}
                onClick={() => onChangeDensity('compact')}
              >
                Compact
              </button>
              <button
                type="button"
                className={`segmented-btn${density === 'comfy' ? ' is-active' : ''}`}
                onClick={() => onChangeDensity('comfy')}
              >
                Comfy
              </button>
            </div>
          </div>

          {/* Organize & Sort */}
          <div className="customize-section">
            <div className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Organize &amp; Sort
            </div>
            <div className="form-grid-2">
              <div className="field-group">
                <label htmlFor="custom-group-by" className="field-label">
                  Group By
                </label>
                <select
                  id="custom-group-by"
                  name="groupBy"
                  value={groupBy}
                  onChange={(e) => onChangeGroupBy(e.target.value)}
                  className="select"
                >
                  <option value="none">None</option>
                  <option value="category">Category</option>
                  <option value="source">Source</option>
                  <option value="status">Status</option>
                </select>
              </div>
              <div className="field-group">
                <label htmlFor="custom-sort-by" className="field-label">
                  Sort By
                </label>
                <select
                  id="custom-sort-by"
                  name="sortBy"
                  value={sortBy}
                  onChange={(e) => onChangeSortBy(e.target.value)}
                  className="select"
                >
                  <option value="port">Port (Low to High)</option>
                  <option value="name">Name</option>
                  <option value="cpu">CPU %</option>
                  <option value="ram">RAM</option>
                  <option value="uptime">Uptime</option>
                </select>
              </div>
            </div>
          </div>

          {/* Card & Column Fields */}
          <div className="customize-section">
            <div className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Card &amp; Column Fields
            </div>
            <div>
              {[
                { id: 'port', label: 'Port number' },
                { id: 'source', label: 'Source tag (Local / Docker)' },
                { id: 'cpuram', label: 'CPU and RAM stats' },
                { id: 'bind', label: 'Bind address' },
                { id: 'uptime', label: 'Uptime duration' },
              ].map((f) => (
                <label key={f.id} className="customize-toggle-row">
                  <span>{f.label}</span>
                  <input
                    type="checkbox"
                    checked={visibleFields[f.id] !== false}
                    onChange={() => onToggleField(f.id)}
                    className="checkbox"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Auto-categorize Rules */}
          <div className="customize-section">
            <div className="inspector-section-header">
              <div className="inspector-section-title">Auto-categorize Rules</div>
              {!readOnly && (
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  onClick={() => setShowAddRule(true)}
                >
                  + Add Rule
                </button>
              )}
            </div>

            <div className="inspector-kv-list" style={{ maxHeight: 200, overflowY: 'auto' }}>
              {rules.map((r) => {
                const cat = categories.find((c) => c.id === r.category_id);
                return (
                  <div key={r.id} className="inspector-kv-row">
                    <span className="mono-num">
                      {r.field} {r.operator} {r.value}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <span
                        className="cat-text"
                        style={{ '--cat-color': cat?.color || 'var(--accent)', fontWeight: 600 } as React.CSSProperties}
                      >
                        → {cat?.name || r.category_id}
                      </span>
                      {!readOnly && (
                        <button
                          type="button"
                          className="btn-icon btn-xs is-ghost"
                          aria-label="Delete rule"
                          onClick={() => handleDeleteRule(r.id)}
                          title="Delete rule"
                        >
                          <Icon name="x" size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {showAddRule && !readOnly && (
              <form
                onSubmit={handleCreateRule}
                className="preflight-panel"
                style={{
                  marginTop: 'var(--space-3)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-2)',
                }}
              >
                <div className="inspector-section-title">Create Rule</div>
                <div className="form-grid-2">
                  <select
                    name="newRuleField"
                    aria-label="Rule match field"
                    value={newRuleField}
                    onChange={(e) => setNewRuleField(e.target.value)}
                    className="select select-sm"
                  >
                    <option value="image">Image name</option>
                    <option value="process">Process name</option>
                    <option value="port">Port range</option>
                    <option value="compose_project">Compose project</option>
                  </select>
                  <select
                    name="newRuleOp"
                    aria-label="Rule operator"
                    value={newRuleOp}
                    onChange={(e) => setNewRuleOp(e.target.value)}
                    className="select select-sm"
                  >
                    <option value="contains">Contains</option>
                    <option value="equals">Equals</option>
                    <option value="range">Range (e.g. 3000-3999)</option>
                    <option value="startswith">Starts with</option>
                  </select>
                </div>
                <input
                  type="text"
                  name="newRuleVal"
                  aria-label="Match value"
                  autoComplete="off"
                  placeholder="Match value (e.g. postgres, 3000-3999)"
                  value={newRuleVal}
                  onChange={(e) => setNewRuleVal(e.target.value)}
                  className="input input-sm"
                  required
                />
                <div className="field-group">
                  <label htmlFor="rule-cat-select" className="field-label">
                    Assign Category
                  </label>
                  <select
                    id="rule-cat-select"
                    name="newRuleCat"
                    value={newRuleCat}
                    onChange={(e) => setNewRuleCat(e.target.value)}
                    className="select select-sm"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => setShowAddRule(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary btn-xs">
                    Save Rule
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Safety */}
          <div className="customize-section">
            <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Safety
            </h3>
            <p className="field-hint">
              Safe Mode is managed from the sidebar footer and automatically re-locks temporary unlocks after 5 minutes.
            </p>
          </div>

          {/* Webhooks & Alerts */}
          <div className="customize-section">
            <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Notifications
            </h3>
            <div className="inspector-section-header">
              <div className="inspector-section-title">Webhooks &amp; Alerting</div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  fontSize: 'var(--text-sm)',
                  color: 'var(--text)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  name="webhookEnabled"
                  checked={webhookEnabled}
                  onChange={(e) => setWebhookEnabled(e.target.checked)}
                  disabled={readOnly}
                  className="checkbox"
                />
                Enabled
              </label>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div className="field-group">
                <label htmlFor="webhook-type" className="field-label">
                  Webhook Type
                </label>
                <select
                  id="webhook-type"
                  name="webhookType"
                  value={webhookType}
                  onChange={(e) => setWebhookType(e.target.value)}
                  disabled={readOnly}
                  className="select"
                >
                  <option value="generic">Generic JSON</option>
                  <option value="ntfy">Ntfy</option>
                  <option value="gotify">Gotify</option>
                  <option value="discord">Discord Webhook</option>
                  <option value="slack">Slack Incoming Webhook</option>
                  <option value="telegram">Telegram Bot</option>
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="webhook-url" className="field-label">
                  Endpoint URL
                </label>
                <input
                  id="webhook-url"
                  name="webhookUrl"
                  type="url"
                  placeholder={
                    webhookType === 'discord'
                      ? 'https://discord.com/api/webhooks/…'
                      : 'https://ntfy.sh/my-portly-alerts'
                  }
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  disabled={readOnly}
                  className="input"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>

              <div className="inspector-section-header" style={{ marginTop: 'var(--space-2)' }}>
                <div className="inspector-section-title">Email Alerts (SMTP)</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={smtpEnabled}
                    onChange={(e) => setSmtpEnabled(e.target.checked)}
                    disabled={readOnly}
                    className="checkbox"
                  />
                  Enabled
                </label>
              </div>
              {smtpEnabled && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: 'var(--space-2)' }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="SMTP host (e.g. smtp.gmail.com)"
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    disabled={readOnly}
                  />
                  <input
                    type="number"
                    className="input"
                    placeholder="587"
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    disabled={readOnly}
                  />
                  <input
                    type="text"
                    className="input"
                    placeholder="SMTP user (optional)"
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    disabled={readOnly}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)' }}>
                    <input
                      type="checkbox"
                      checked={smtpTls}
                      onChange={(e) => setSmtpTls(e.target.checked)}
                      disabled={readOnly}
                      className="checkbox"
                    />
                    TLS
                  </label>
                  <input
                    type="password"
                    className="input"
                    placeholder="SMTP password"
                    value={smtpPassword}
                    onChange={(e) => setSmtpPassword(e.target.value)}
                    disabled={readOnly}
                  />
                  <input
                    type="email"
                    className="input"
                    placeholder="Recipient (to@example.com)"
                    value={smtpTo}
                    onChange={(e) => setSmtpTo(e.target.value)}
                    disabled={readOnly}
                  />
                </div>
              )}

              <div className="inspector-section-header" style={{ marginTop: 'var(--space-2)' }}>
                <div className="inspector-section-title">Quiet Hours &amp; Muted Apps</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={quietEnabled}
                    onChange={(e) => setQuietEnabled(e.target.checked)}
                    disabled={readOnly}
                    className="checkbox"
                  />
                  Quiet Hours
                </label>
              </div>
              {quietEnabled && (
                <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="22:00"
                    value={quietStart}
                    onChange={(e) => setQuietStart(e.target.value)}
                    disabled={readOnly}
                    style={{ maxWidth: 90 }}
                  />
                  <span className="drawer-subtitle">to</span>
                  <input
                    type="text"
                    className="input"
                    placeholder="07:00"
                    value={quietEnd}
                    onChange={(e) => setQuietEnd(e.target.value)}
                    disabled={readOnly}
                    style={{ maxWidth: 90 }}
                  />
                </div>
              )}
              <div className="field-group">
                <label htmlFor="alerts-muted-apps" className="field-label">
                  Muted Apps / Containers (comma-separated)
                </label>
                <input
                  id="alerts-muted-apps"
                  type="text"
                  className="input"
                  placeholder="e.g. redis, watchtower"
                  value={mutedApps}
                  onChange={(e) => setMutedApps(e.target.value)}
                  disabled={readOnly}
                />
              </div>

              {webhookFeedback && <div className="inspector-banner is-info">{webhookFeedback}</div>}

              {!readOnly && (
                <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    style={{ flex: 1 }}
                    onClick={handleTestWebhook}
                    disabled={testingWebhook}
                  >
                    {testingWebhook ? 'Sending…' : 'Test Alert'}
                  </button>
                  {smtpEnabled && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      style={{ flex: 1 }}
                      onClick={handleTestEmail}
                      disabled={testingEmail}
                    >
                      {testingEmail ? 'Sending…' : 'Test Email'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    style={{ flex: 1 }}
                    onClick={handleSaveWebhook}
                  >
                    Save Alerts
                  </button>
                </div>
              )}
            </div>
          </div>
          {/* Data */}
          <div className="customize-section">
            <h3 className="inspector-section-title" style={{ marginBottom: 'var(--space-2)' }}>
              Data
            </h3>
            <p className="field-hint" style={{ marginBottom: 'var(--space-2)' }}>
              Export or restore settings, layout, themes, categories, and rules as JSON.
            </p>
            {dataFeedback && <div className="inspector-banner is-info" style={{ marginBottom: 'var(--space-2)' }}>{dataFeedback}</div>}
            <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void handleExportJson()}
              >
                Export JSON
              </button>
              {!readOnly && (
                <label className="btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                  <span>Import JSON</span>
                  <input
                    type="file"
                    accept="application/json,.json"
                    aria-label="Import configuration JSON"
                    onChange={(e) => void handleImportJson(e)}
                    style={{ display: 'none' }}
                  />
                </label>
              )}
            </div>
            {!readOnly && (
              <div style={{ marginTop: 'var(--space-3)' }}>
                <div className="drawer-subtitle" style={{ marginBottom: 4 }}>
                  Scheduled Backups: {Number(backupInterval) > 0 ? `Every ${backupInterval}h` : 'Disabled (set PORTLY_BACKUP_INTERVAL_HOURS)'}
                </div>
                {scheduledBackups.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {scheduledBackups.slice(0, 5).map((b) => (
                      <div key={b.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 'var(--text-xs)' }}>
                        <span className="mono-num">{b.name}</span>
                        <a
                          href={api.scheduledBackupDownloadUrl(b.name)}
                          download={b.name}
                          className="btn-secondary btn-xs"
                          style={{ textDecoration: 'none' }}
                        >
                          Download
                        </a>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
