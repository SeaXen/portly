import React, { useEffect, useState } from 'react';
import { api } from '../../api';
import type { AppItem, Category } from '../../types';
import { AppGlyph } from '../../layouts/AppGlyph';
import { ConfirmDialog } from '../ConfirmDialog';
import { useToast } from '../Toast';
import { AppDetailData, SafeActionRunner } from './inspectorUtils';

export interface SettingsTabProps {
  app: AppItem;
  detail: AppDetailData | null;
  categories: Category[];
  readOnly: boolean;
  onRefreshApps: () => void;
  onRefreshDetail: () => Promise<void>;
  onRunSafeAction: SafeActionRunner;
  onClose: () => void;
}

interface EnvPair {
  key: string;
  value: string;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  app,
  detail,
  categories,
  readOnly,
  onRefreshApps,
  onRefreshDetail,
  onRunSafeAction,
  onClose,
}) => {
  const { success, error, warning } = useToast();
  const mergedApp = detail?.app ? { ...app, ...detail.app } : app;
  const isCustomApp = mergedApp.source === 'custom' || mergedApp.id.startsWith('custom:');

  // General metadata overrides
  const [name, setName] = useState(mergedApp.name);
  const [categoryId, setCategoryId] = useState(mergedApp.category_id);
  const [tagsStr, setTagsStr] = useState((mergedApp.tags || []).join(', '));
  const [notes, setNotes] = useState(mergedApp.notes || '');
  const [iconOverride, setIconOverride] = useState(mergedApp.icon || '');
  const [savingOverrides, setSavingOverrides] = useState(false);

  // Custom app runtime configuration
  const [host, setHost] = useState(mergedApp.host || 'localhost');
  const [port, setPort] = useState<number>(mergedApp.port || 3000);
  const [startCmd, setStartCmd] = useState(mergedApp.start_cmd || '');
  const [stopCmd, setStopCmd] = useState(mergedApp.stop_cmd || '');
  const [updateCmd, setUpdateCmd] = useState(mergedApp.update_cmd || '');
  const [startOnBoot, setStartOnBoot] = useState<boolean>(Boolean(mergedApp.start_on_boot));
  const [workdir, setWorkdir] = useState(mergedApp.workdir || '');
  const [logFile, setLogFile] = useState(mergedApp.log_file || '');
  const [healthPath, setHealthPath] = useState(mergedApp.health_path ?? '/health');
  const [healthInterval, setHealthInterval] = useState<number>(mergedApp.health_interval ?? 30);
  const [expectedStatus, setExpectedStatus] = useState(
    mergedApp.expected_status || '200,204,301,302',
  );
  const [envPairs, setEnvPairs] = useState<EnvPair[]>(() =>
    Object.entries(mergedApp.env || {}).map(([key, value]) => ({
      key,
      value: String(value ?? ''),
    })),
  );
  const [savingCustom, setSavingCustom] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const tagsJoined = (mergedApp.tags || []).join(', ');
  const envSerialized = JSON.stringify(mergedApp.env || {});

  useEffect(() => {
    setName(mergedApp.name);
    setCategoryId(mergedApp.category_id);
    setTagsStr(tagsJoined);
    setNotes(mergedApp.notes || '');
    setIconOverride(mergedApp.icon || '');
    setHost(mergedApp.host || 'localhost');
    setPort(mergedApp.port || 3000);
    setStartCmd(mergedApp.start_cmd || '');
    setStopCmd(mergedApp.stop_cmd || '');
    setUpdateCmd(mergedApp.update_cmd || '');
    setStartOnBoot(Boolean(mergedApp.start_on_boot));
    setWorkdir(mergedApp.workdir || '');
    setLogFile(mergedApp.log_file || '');
    setHealthPath(mergedApp.health_path ?? '/health');
    setHealthInterval(mergedApp.health_interval ?? 30);
    setExpectedStatus(mergedApp.expected_status || '200,204,301,302');
    const parsedEnv = JSON.parse(envSerialized) as Record<string, unknown>;
    setEnvPairs(
      Object.entries(parsedEnv).map(([key, value]) => ({
        key,
        value: String(value ?? ''),
      })),
    );
  }, [
    mergedApp.id,
    mergedApp.name,
    mergedApp.category_id,
    tagsJoined,
    envSerialized,
    mergedApp.notes,
    mergedApp.icon,
    mergedApp.host,
    mergedApp.port,
    mergedApp.start_cmd,
    mergedApp.stop_cmd,
    mergedApp.update_cmd,
    mergedApp.start_on_boot,
    mergedApp.workdir,
    mergedApp.log_file,
    mergedApp.health_path,
    mergedApp.health_interval,
    mergedApp.expected_status,
  ]);

  const handleSaveOverrides = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    setSavingOverrides(true);
    try {
      const tags = tagsStr
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await api.patchApp(app.id, {
        name: name.trim() || app.name,
        category_id: categoryId,
        tags,
        notes,
        icon: iconOverride.trim(),
      });
      success('Service metadata saved.');
      onRefreshApps();
      await onRefreshDetail();
    } catch (e: any) {
      error(`Failed to save settings: ${e.message}`);
    } finally {
      setSavingOverrides(false);
    }
  };

  const handleSaveCustomConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    setSavingCustom(true);
    try {
      const envObj: Record<string, string> = {};
      for (const pair of envPairs) {
        const k = pair.key.trim();
        if (k) {
          envObj[k] = pair.value;
        }
      }
      await api.saveCustomApp({
        id: mergedApp.id,
        name: name.trim() || mergedApp.name,
        host: host.trim() || 'localhost',
        port,
        health_path: healthPath,
        health_interval: healthInterval,
        start_cmd: startCmd.trim() || undefined,
        stop_cmd: stopCmd.trim() || undefined,
        update_cmd: updateCmd.trim() || undefined,
        start_on_boot: startOnBoot,
        workdir: workdir.trim() || undefined,
        log_file: logFile.trim() || undefined,
        expected_status: expectedStatus.trim() || '200,204,301,302',
        custom_headers: mergedApp.custom_headers || {},
        env: envObj,
      });
      success('Custom app configuration updated.');
      onRefreshApps();
      await onRefreshDetail();
    } catch (e: any) {
      error(`Failed to save custom app configuration: ${e.message}`);
    } finally {
      setSavingCustom(false);
    }
  };

  const handleDeleteCustomApp = () => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    setShowDeleteConfirm(true);
  };

  const confirmDeleteCustomApp = () => {
    setShowDeleteConfirm(false);
    onRunSafeAction(`Delete custom app '${mergedApp.name}'`, async () => {
      setDeleting(true);
      try {
        await api.deleteCustomApp(app.id);
        success(`Deleted '${mergedApp.name}'.`);
        onRefreshApps();
        onClose();
      } catch (e: any) {
        error(`Failed to delete custom app: ${e.message}`);
      } finally {
        setDeleting(false);
      }
    });
  };

  return (
    <>
      {readOnly && (
        <div className="inspector-banner is-warning" role="note">
          Viewer role is read-only. Editing and deletion controls are disabled.
        </div>
      )}

      {/* General Service Metadata */}
      <form className="inspector-section" onSubmit={handleSaveOverrides}>
        <h3 className="inspector-section-title">Service Customization</h3>

        <div className="field-group">
          <label htmlFor="settings-name" className="field-label">
            Display Name
          </label>
          <input
            id="settings-name"
            name="customName"
            type="text"
            className="input"
            disabled={readOnly}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
        </div>

        <div className="form-grid-2">
          <div className="field-group">
            <label htmlFor="settings-category" className="field-label">
              Category
            </label>
            <select
              id="settings-category"
              name="customCategory"
              className="select"
              disabled={readOnly}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label htmlFor="settings-icon" className="field-label">
              Icon Override
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AppGlyph
                name={name || mergedApp.name}
                icon={iconOverride.trim() || undefined}
                appId={app.id}
                tryFavicon={mergedApp.is_web === true}
                size={32}
                radius={8}
              />
              <input
                id="settings-icon"
                name="iconOverride"
                type="text"
                className="input"
                disabled={readOnly}
                placeholder="https://... or /icons/..."
                value={iconOverride}
                onChange={(e) => setIconOverride(e.target.value)}
                autoComplete="off"
              />
            </div>
          </div>
        </div>

        <div className="field-group">
          <label htmlFor="settings-tags" className="field-label">
            Tags (comma-separated)
          </label>
          <input
            id="settings-tags"
            name="tagsStr"
            type="text"
            className="input"
            disabled={readOnly}
            value={tagsStr}
            onChange={(e) => setTagsStr(e.target.value)}
            autoComplete="off"
          />
        </div>

        <div className="field-group">
          <label htmlFor="settings-notes" className="field-label">
            Notes
          </label>
          <textarea
            id="settings-notes"
            name="notes"
            className="textarea"
            rows={3}
            disabled={readOnly}
            placeholder="Operational runbook notes, owner, or links…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        {!readOnly && (
          <div>
            <button type="submit" className="btn-primary btn-sm" disabled={savingOverrides}>
              {savingOverrides ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        )}
      </form>

      {/* Custom App Runtime & Secrets */}
      {isCustomApp && (
        <form className="inspector-section" onSubmit={handleSaveCustomConfig}>
          <h3 className="inspector-section-title">Custom App Runtime & Health</h3>

          <div className="form-grid-2">
            <div className="field-group">
              <label htmlFor="settings-custom-host" className="field-label">
                Host
              </label>
              <input
                id="settings-custom-host"
                type="text"
                className="input"
                disabled={readOnly}
                value={host}
                onChange={(e) => setHost(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="settings-custom-port" className="field-label">
                Port
              </label>
              <input
                id="settings-custom-port"
                type="number"
                className="input mono-num"
                disabled={readOnly}
                value={port}
                onChange={(e) => setPort(parseInt(e.target.value, 10) || 0)}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label htmlFor="settings-start-cmd" className="field-label">
                Start Command
              </label>
              <input
                id="settings-start-cmd"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                value={startCmd}
                onChange={(e) => setStartCmd(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="settings-stop-cmd" className="field-label">
                Stop Command
              </label>
              <input
                id="settings-stop-cmd"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                placeholder="auto"
                value={stopCmd}
                onChange={(e) => setStopCmd(e.target.value)}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label htmlFor="settings-workdir" className="field-label">
                Working Directory
              </label>
              <input
                id="settings-workdir"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                value={workdir}
                onChange={(e) => setWorkdir(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="settings-log-file" className="field-label">
                Log File Path
              </label>
              <input
                id="settings-log-file"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                value={logFile}
                onChange={(e) => setLogFile(e.target.value)}
              />
            </div>
          </div>

          <div className="form-grid-health">
            <div className="field-group">
              <label htmlFor="settings-health-path" className="field-label">
                Health Path
              </label>
              <input
                id="settings-health-path"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                value={healthPath}
                onChange={(e) => setHealthPath(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="settings-health-interval" className="field-label">
                Interval (sec)
              </label>
              <input
                id="settings-health-interval"
                type="number"
                className="input mono-num"
                disabled={readOnly}
                min={5}
                max={3600}
                value={healthInterval}
                onChange={(e) => setHealthInterval(parseInt(e.target.value, 10) || 30)}
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field-group">
              <label htmlFor="settings-expected-status" className="field-label">
                Expected HTTP Status Codes
              </label>
              <input
                id="settings-expected-status"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                value={expectedStatus}
                onChange={(e) => setExpectedStatus(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="settings-update-cmd" className="field-label">
                Update Command
              </label>
              <input
                id="settings-update-cmd"
                type="text"
                className="input mono-num"
                disabled={readOnly}
                placeholder="git pull && npm run build"
                value={updateCmd}
                onChange={(e) => setUpdateCmd(e.target.value)}
              />
            </div>
          </div>

          <label className="status-pill" style={{ cursor: readOnly ? 'not-allowed' : 'pointer' }}>
            <input
              type="checkbox"
              className="checkbox"
              disabled={readOnly}
              checked={startOnBoot}
              onChange={(e) => setStartOnBoot(e.target.checked)}
            />
            <span>Start on boot</span>
          </label>

          <div className="field-group">
            <div className="inspector-section-header">
              <span className="field-label">Environment Variables</span>
              {!readOnly && (
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  onClick={() => setEnvPairs((prev) => [...prev, { key: '', value: '' }])}
                >
                  + Add Variable
                </button>
              )}
            </div>
            <span className="field-hint">
              Leave masked values (&quot;********&quot;) unchanged to preserve existing secrets.
            </span>

            {envPairs.map((pair, idx) => (
              <div key={idx} className="inspector-actions-row">
                <input
                  type="text"
                  aria-label={`Environment key ${idx + 1}`}
                  className="input input-sm mono-num"
                  style={{ flex: 1 }}
                  disabled={readOnly}
                  placeholder="KEY"
                  value={pair.key}
                  onChange={(e) => {
                    const nextKey = e.target.value;
                    setEnvPairs((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, key: nextKey } : item)),
                    );
                  }}
                />
                <input
                  type="text"
                  aria-label={`Environment value ${idx + 1}`}
                  className="input input-sm mono-num"
                  style={{ flex: 1.4 }}
                  disabled={readOnly}
                  placeholder="VALUE"
                  value={pair.value}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setEnvPairs((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, value: nextVal } : item)),
                    );
                  }}
                />
                {!readOnly && (
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    aria-label={`Remove variable ${pair.key || idx + 1}`}
                    onClick={() =>
                      setEnvPairs((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>

          {!readOnly && (
            <div>
              <button type="submit" className="btn-primary btn-sm" disabled={savingCustom}>
                {savingCustom ? 'Saving…' : 'Save Custom Configuration'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* Danger Zone: Delete Custom App */}
      {isCustomApp && !readOnly && (
        <div className="inspector-section">
          <div className="inspector-section-header">
            <div>
              <div className="inspector-section-title">Danger Zone</div>
              <div className="inspector-section-desc">
                Stop and permanently remove this custom app from Portly.
              </div>
            </div>
            <button
              type="button"
              className="btn-danger btn-sm"
              disabled={deleting}
              onClick={handleDeleteCustomApp}
            >
              {deleting ? 'Deleting…' : 'Delete Custom App'}
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title="Delete Custom App?"
        message={`Are you sure you want to delete '${mergedApp.name}'? Any running process managed by this entry will be stopped and its configuration removed.`}
        confirmLabel="Delete App"
        isDanger={true}
        onConfirm={confirmDeleteCustomApp}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </>
  );
};

export default SettingsTab;
