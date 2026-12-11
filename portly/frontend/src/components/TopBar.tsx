import React, { useRef, useState } from 'react';
import { api } from '../api';
import { useBreakpoint } from '../hooks/useBreakpoint';
import { useOptionalTelemetry } from '../state/TelemetryContext';
import type { StatsData } from '../types';
import { BrandMark } from './BrandMark';
import { ConfirmDialog } from './ConfirmDialog';
import { Dropdown } from './Dropdown';
import { Icon } from './Icon';
import { useToast } from './Toast';

export interface TopBarProps {
  title: string;
  search?: string;
  onSearchChange?: (val: string) => void;
  onOpenCommandPalette: () => void;
  onOpenAddApp: () => void;
  onTriggerScan: () => void | Promise<void>;
  theme: string;
  onToggleTheme: () => void;
  lastScanTime?: number;
  stats?: StatsData | null;
  streamDown?: boolean;
  kioskMode?: boolean;
  onToggleKiosk?: () => void;
  user?: any;
  onOpenUserManagement?: () => void;
  onLogout?: () => void;
  readOnly?: boolean;
  onOpenSystemDrawer?: () => void;
  onOpenMobileMenu?: () => void;
  scanning?: boolean;
}

function ThemeIcon({ theme }: { theme: string }) {
  switch (theme) {
    case 'dark':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z" />
        </svg>
      );
    case 'light':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <line x1="12" y1="2" x2="12" y2="4" />
          <line x1="12" y1="20" x2="12" y2="22" />
          <line x1="4.93" y1="4.93" x2="6.34" y2="6.34" />
          <line x1="17.66" y1="17.66" x2="19.07" y2="19.07" />
          <line x1="2" y1="12" x2="4" y2="12" />
          <line x1="20" y1="12" x2="22" y2="12" />
          <line x1="4.93" y1="19.07" x2="6.34" y2="17.66" />
          <line x1="17.66" y1="6.34" x2="19.07" y2="4.93" />
        </svg>
      );
    case 'oled':
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="3" width="20" height="14" rx="2" />
          <line x1="8" y1="21" x2="16" y2="21" />
          <line x1="12" y1="17" x2="12" y2="21" />
        </svg>
      );
  }
}

function metricSeverityClass(percent?: number): string {
  if (typeof percent !== 'number') return '';
  if (percent >= 90) return ' is-danger';
  if (percent >= 75) return ' is-warn';
  return '';
}

function formatMetricPercent(percent?: number, fallback?: string): string {
  if (typeof percent === 'number' && Number.isFinite(percent)) {
    return `${Math.round(percent)}%`;
  }
  return fallback || '—';
}

export const TopBar: React.FC<TopBarProps> = ({
  title,
  search = '',
  onOpenCommandPalette,
  onOpenAddApp,
  onTriggerScan,
  theme,
  onToggleTheme,
  lastScanTime: propLastScanTime,
  stats: propStats,
  streamDown: propStreamDown,
  kioskMode,
  onToggleKiosk,
  user,
  onLogout,
  readOnly = false,
  onOpenSystemDrawer,
  onOpenMobileMenu,
  scanning: controlledScanning,
}) => {
  const bp = useBreakpoint();
  const isPhone = bp === 'phone';
  const telemetry = useOptionalTelemetry();
  const stats = telemetry?.stats ?? propStats ?? null;
  const streamLastScanTime = telemetry?.lastScanTime ?? 0;
  const streamDown = telemetry?.streamDown ?? propStreamDown ?? false;
  const [internalScanning, setInternalScanning] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<any>(null);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { success, error } = useToast();

  const isScanning = controlledScanning ?? internalScanning;
  const effectiveLastScan = propLastScanTime ?? streamLastScanTime;
  const secondsAgo =
    effectiveLastScan > 0 ? Math.max(1, Math.round(Date.now() / 1000 - effectiveLastScan)) : 1;

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    file
      .text()
      .then((text) => {
        setPendingBackup(JSON.parse(text));
        setShowRestoreConfirm(true);
      })
      .catch((err: any) => error(`Restore failed: Invalid backup file (${err.message})`));
  };

  const resetFileInput = () => {
    if (fileInputRef.current) fileInputRef.current.value = '';
    setPendingBackup(null);
    setShowRestoreConfirm(false);
  };

  const confirmRestore = async () => {
    const backup = pendingBackup;
    resetFileInput();
    if (!backup) return;
    try {
      await api.importBackup(backup);
      success('Backup restored successfully. Reloading…');
      setTimeout(() => window.location.reload(), 600);
    } catch (err: any) {
      error(`Restore failed: ${err.message}`);
    }
  };

  const handleScan = async () => {
    if (isScanning) return;
    setInternalScanning(true);
    try {
      await onTriggerScan();
    } finally {
      setTimeout(() => setInternalScanning(false), 600);
    }
  };

  const themeTitle =
    theme === 'dark'
      ? 'Theme: Obsidian Dark (switch to Light)'
      : theme === 'light'
        ? 'Theme: Daylight Paper (switch to OLED)'
        : theme === 'oled'
          ? 'Theme: Pure OLED (switch to System)'
          : 'Theme: System (switch to Dark)';

  const cpuVal = formatMetricPercent(stats?.cpu?.percent, stats?.cpu?.value);
  const ramVal = formatMetricPercent(stats?.memory?.percent, stats?.memory?.value);
  const diskVal = formatMetricPercent(stats?.disk?.percent, stats?.disk?.value);
  const upVal = stats?.listening?.value ?? '—';

  if (isPhone) {
    return (
      <header className="app-topbar app-topbar--phone">
        <div className="topbar-left">
          <span className="sidebar-brand-mark" aria-hidden="true">
            <BrandMark size={18} />
          </span>
          <h1 className="topbar-title">{title}</h1>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="btn-icon"
            aria-label="Search"
            title="Search services, ports, commands"
            onClick={onOpenCommandPalette}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </button>

          <button
            type="button"
            className={`btn-icon${isScanning ? ' is-loading' : ''}`}
            aria-label={isScanning ? 'Scanning services' : 'Refresh services'}
            title="Rescan sockets and Docker containers"
            disabled={readOnly || isScanning}
            onClick={handleScan}
          >
            <Icon name="refresh" size={16} className={isScanning ? 'spin' : undefined} />
          </button>
        </div>
      </header>
    );
  }

  return (
    <header className="app-topbar">
      {/* Left: Title & Live status */}
      <div className="topbar-left">
        {onOpenMobileMenu && bp !== 'desktop' && (
          <button
            type="button"
            className="topbar-menu-btn"
            aria-label="Open navigation menu"
            onClick={onOpenMobileMenu}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
        )}

        <h1 className="topbar-title">{title}</h1>

        <span className={`topbar-live-pill${streamDown ? ' is-offline' : ''}`}>
          <span className="topbar-live-dot" aria-hidden="true" />
          <span className="mono-num">
            {streamDown ? 'Reconnecting' : `Live · ${secondsAgo}s`}
          </span>
        </span>
      </div>

      {/* Center: Command Palette / Search trigger */}
      <div className="topbar-center">
        <button
          type="button"
          className="topbar-search-trigger"
          title="Search or run command (⌘K / Ctrl+K)"
          onClick={onOpenCommandPalette}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className="topbar-search-placeholder">
            {search ? (
              <>
                <span className="sr-only">Search services: </span>
                Filter: {search}
              </>
            ) : (
              'Search services, ports, commands…'
            )}
          </span>
          <kbd className="kbd" aria-hidden="true">⌘K</kbd>
        </button>
      </div>

      {/* Right: Telemetry Ribbon + Utility Controls + Add App */}
      <div className="topbar-right">
        <button
          type="button"
          className="telemetry-ribbon"
          onClick={onOpenSystemDrawer}
          title="Open System Hardware Drawer"
        >
          <span className="sr-only">System hardware telemetry: </span>
          <span className="telemetry-item">
            <span className="telemetry-label">CPU</span>
            <span className={`telemetry-value${metricSeverityClass(stats?.cpu?.percent)}`}>
              {cpuVal}
            </span>
          </span>
          <span className="telemetry-sep telemetry-ram-sep" aria-hidden="true">·</span>
          <span className="telemetry-item telemetry-ram">
            <span className="telemetry-label">RAM</span>
            <span className={`telemetry-value${metricSeverityClass(stats?.memory?.percent)}`}>
              {ramVal}
            </span>
          </span>
          <span className="telemetry-sep telemetry-disk-sep" aria-hidden="true">·</span>
          <span className="telemetry-item telemetry-disk">
            <span className="telemetry-label">Disk</span>
            <span className={`telemetry-value${metricSeverityClass(stats?.disk?.percent)}`}>
              {diskVal}
            </span>
          </span>
          <span className="telemetry-sep" aria-hidden="true">·</span>
          <span className="telemetry-item">
            <span className="telemetry-value">{upVal}</span>
            <span className="telemetry-label">Up</span>
          </span>
        </button>

        <Dropdown
          ariaLabel="More actions"
          trigger={
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-label="More actions"
              title="Theme, rescan, kiosk, export, and account"
            >
              <span>⋯</span>
            </button>
          }
        >
          {({ close }) => (
            <>
              <button
                type="button"
                role="menuitem"
                className="dropdown-item"
                data-theme-icon={theme}
                title={themeTitle}
                onClick={() => {
                  onToggleTheme();
                  close();
                }}
              >
                <ThemeIcon theme={theme} />
                <span>Theme: {theme}</span>
              </button>

              {!readOnly && (
                <button
                  type="button"
                  role="menuitem"
                  className="dropdown-item"
                  disabled={isScanning}
                  onClick={() => {
                    void handleScan();
                    close();
                  }}
                >
                  <Icon name="refresh" size={14} className={isScanning ? 'spin' : undefined} />
                  <span>{isScanning ? 'Scanning…' : 'Rescan services'}</span>
                </button>
              )}

              {onToggleKiosk && (
                <button
                  type="button"
                  role="menuitem"
                  className="dropdown-item"
                  onClick={() => {
                    onToggleKiosk();
                    close();
                  }}
                >
                  <span>{kioskMode ? 'Exit kiosk mode' : 'Enter kiosk mode'}</span>
                </button>
              )}

              {!readOnly && (
                <>
                  <div className="dropdown-divider" role="separator" />
                  <a
                    href={api.exportUrl('csv')}
                    download="portly-ports.csv"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={close}
                  >
                    <span>Export CSV Table</span>
                  </a>
                  <a
                    href={api.exportUrl('markdown')}
                    download="portly-ports.md"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={close}
                  >
                    <span>Export Markdown Sheet</span>
                  </a>
                  <a
                    href={api.exportUrl('json')}
                    download="portly-backup.json"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={close}
                  >
                    <span>Export JSON Backup</span>
                  </a>
                  <button
                    type="button"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={() => {
                      close();
                      fileInputRef.current?.click();
                    }}
                  >
                    <span>Restore Backup</span>
                  </button>
                </>
              )}

              {user && onLogout && (
                <>
                  <div className="dropdown-divider" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="dropdown-item"
                    onClick={() => {
                      close();
                      onLogout();
                    }}
                  >
                    <span>Sign out ({user.username})</span>
                  </button>
                </>
              )}
            </>
          )}
        </Dropdown>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          onChange={handleImport}
          className="sr-only"
          aria-label="Restore backup file"
        />

        {!readOnly && (
          <button
            type="button"
            className="btn-primary"
            onClick={onOpenAddApp}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>Add App</span>
          </button>
        )}
      </div>

      <ConfirmDialog
        isOpen={showRestoreConfirm}
        title="Restore Backup?"
        message="Restoring will overwrite existing data with the selected backup. Sections applied: categories, rules, custom apps, views, app overrides, and settings."
        confirmLabel="Restore Backup"
        isDanger={true}
        onConfirm={confirmRestore}
        onCancel={resetFileInput}
      />
    </header>
  );
};
