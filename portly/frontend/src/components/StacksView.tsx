import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { ComposeStack, PreflightResponse } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState } from './EmptyState';
import { Icon } from './Icon';
import { useToast } from './Toast';
import '../styles/views.css';

interface StacksViewProps {
  safeMode: boolean;
  readOnly?: boolean;
  onUnlockAndRun?: (label: string, fn: () => void | Promise<void>) => void;
}

function getStackSource(stack: ComposeStack): 'portly' | 'discovered' {
  return stack.compose_source ?? stack.source ?? 'portly';
}

export const StacksView: React.FC<StacksViewProps> = ({
  safeMode,
  readOnly = false,
  onUnlockAndRun,
}) => {
  const { success, error, warning } = useToast();
  const [stacks, setStacks] = useState<ComposeStack[]>([]);
  const [selectedStack, setSelectedStack] = useState<ComposeStack | null>(null);
  const [loading, setLoading] = useState(true);

  const [isEditing, setIsEditing] = useState(false);
  const [stackName, setStackName] = useState('');
  const [stackYaml, setStackYaml] = useState('');
  const [saving, setSaving] = useState(false);

  const [preflightChecking, setPreflightChecking] = useState(false);
  const [preflightResult, setPreflightResult] = useState<PreflightResponse | null>(null);

  const [executingAction, setExecutingAction] = useState<string | null>(null);
  const [executionOutput, setExecutionOutput] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showDownConfirm, setShowDownConfirm] = useState(false);

  const selectedNameRef = useRef<string | null>(null);
  selectedNameRef.current = selectedStack?.name ?? null;

  const loadStacks = useCallback(async (selectName?: string) => {
    try {
      const data = await api.getComposeStacks();
      const nextStacks = data.stacks || [];
      setStacks(nextStacks);
      const targetName = selectName ?? selectedNameRef.current;
      if (targetName) {
        const match = nextStacks.find((s) => s.name === targetName);
        if (match) {
          setSelectedStack(match);
          setStackName(match.name);
          setStackYaml(match.compose_yaml);
          return;
        }
      }
      if (nextStacks.length > 0 && !targetName) {
        setSelectedStack(nextStacks[0]);
        setStackName(nextStacks[0].name);
        setStackYaml(nextStacks[0].compose_yaml);
      } else if (nextStacks.length === 0) {
        setSelectedStack(null);
      }
    } catch {
      // Ignored
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStacks();
  }, [loadStacks]);

  const handleSelectStack = (stack: ComposeStack) => {
    setSelectedStack(stack);
    setStackName(stack.name);
    setStackYaml(stack.compose_yaml);
    setIsEditing(false);
    setPreflightResult(null);
    setExecutionOutput(null);
  };

  const handleNewStack = () => {
    if (readOnly) return;
    setSelectedStack(null);
    setStackName('my-new-stack');
    setStackYaml(
      `version: '3.8'\nservices:\n  web:\n    image: nginx:alpine\n    ports:\n      - "8080:80"\n    restart: unless-stopped\n`,
    );
    setIsEditing(true);
    setPreflightResult(null);
    setExecutionOutput(null);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setPreflightResult(null);
    if (selectedStack) {
      setStackName(selectedStack.name);
      setStackYaml(selectedStack.compose_yaml);
    } else if (stacks.length > 0) {
      handleSelectStack(stacks[0]);
    } else {
      setStackName('');
      setStackYaml('');
    }
  };

  const handleRunPreflight = async () => {
    if (!stackYaml.trim()) {
      warning('Please enter Compose YAML content.');
      return;
    }
    setPreflightChecking(true);
    try {
      const res = await api.checkPreflight({ compose_content: stackYaml });
      setPreflightResult(res);
      if (res.has_collision) {
        warning(`Preflight detected ${res.collisions.length} collision(s)!`);
      } else {
        success('Preflight passed! All ports are free to bind.');
      }
    } catch (err: any) {
      error(`Preflight check failed: ${err.message}`);
    } finally {
      setPreflightChecking(false);
    }
  };

  const handleSaveStack = async (force: boolean = false) => {
    if (readOnly) return;
    if (!stackName.trim() || !stackYaml.trim()) {
      warning('Stack name and YAML content are required.');
      return;
    }
    setSaving(true);
    try {
      await api.saveComposeStack({
        name: stackName.trim(),
        compose_yaml: stackYaml,
        force,
      });
      success(`Stack '${stackName}' saved!`);
      setIsEditing(false);
      await loadStacks(stackName.trim());
    } catch (err: any) {
      if (err.code === 'PORT_COLLISION' && !force) {
        warning('Cannot save stack: port collision detected. Review preflight check.');
        if (err.preflight) setPreflightResult(err.preflight);
      } else {
        error(`Failed to save stack: ${err.message}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const runStackAction = async (action: 'up' | 'down' | 'restart' | 'stop') => {
    if (readOnly || !selectedStack) return;
    setExecutingAction(action);
    setExecutionOutput('Executing docker compose…');
    try {
      const res = await api.executeStackAction(selectedStack.name, action);
      if (res.status === 'success') {
        success(res.message);
      } else {
        error(res.message);
      }
      setExecutionOutput(res.output || res.message || 'Operation finished.');
      await loadStacks(selectedStack.name);
    } catch (err: any) {
      error(`Stack action failed: ${err.message}`);
      setExecutionOutput(`Error: ${err.message}`);
    } finally {
      setExecutingAction(null);
    }
  };

  const handleStackAction = (action: 'up' | 'down' | 'restart' | 'stop') => {
    if (readOnly || !selectedStack) return;
    if (safeMode) {
      if (onUnlockAndRun) {
        onUnlockAndRun(`Compose ${action} for ${selectedStack.name}`, () => runStackAction(action));
      } else {
        warning('Safe mode is ON. Unlock safe mode in the sidebar to control stacks.');
      }
      return;
    }
    void runStackAction(action);
  };

  const confirmDeleteStack = async () => {
    if (readOnly || !selectedStack) return;
    setShowDeleteConfirm(false);
    try {
      await api.deleteComposeStack(selectedStack.name);
      success(`Stack '${selectedStack.name}' deleted.`);
      setSelectedStack(null);
      void loadStacks();
    } catch (err: any) {
      error(`Failed to delete stack: ${err.message}`);
    }
  };

  const selectedSource = selectedStack ? getStackSource(selectedStack) : 'portly';

  return (
    <div className="stacks-layout">
      {/* Left: Stacks Directory Panel */}
      <div className="stacks-sidebar">
        <div className="panel-header" style={{ padding: 0, borderBottom: 'none' }}>
          <div>
            <h2 className="drawer-title">Compose Stacks</h2>
            <div className="drawer-subtitle">{stacks.length} stack(s)</div>
          </div>
          {!readOnly && (
            <button type="button" className="btn-primary btn-sm" onClick={handleNewStack}>
              + New
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', overflowY: 'auto', flex: 1 }}>
          {loading ? (
            <div aria-busy="true" aria-label="Loading stacks" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line" />
            </div>
          ) : stacks.length === 0 ? (
            <EmptyState
              variant="empty"
              title="No compose stacks yet"
              message="Create a multi-container stack or start a Docker Compose project on this host."
            />
          ) : (
            stacks.map((s) => {
              const isSelected = selectedStack?.name === s.name;
              const src = getStackSource(s);
              return (
                <button
                  key={s.name}
                  type="button"
                  aria-label={`Select stack ${s.name}`}
                  onClick={() => handleSelectStack(s)}
                  className={`stack-list-item${isSelected ? ' is-active' : ''}`}
                  style={{ textAlign: 'left', width: '100%' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
                    <span style={{ fontWeight: 600, color: 'var(--text)' }}>{s.name}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <span className={`badge ${src === 'discovered' ? 'badge-neutral' : 'badge-accent'}`}>
                        {src === 'discovered' ? 'Discovered' : 'Portly'}
                      </span>
                      <span
                        className={`status-dot ${s.status === 'running' ? 'status-dot-up' : 'status-dot-unknown'}`}
                        title={s.status}
                      />
                    </div>
                  </div>
                  <div
                    className="drawer-subtitle"
                    style={{ display: 'flex', justifyContent: 'space-between', marginTop: 'var(--space-1)' }}
                  >
                    <span>{s.containers_running} container(s)</span>
                    <span className="mono-num">
                      {s.ports.length > 0 ? `:${s.ports.join(', :')}` : 'No ports'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right: Stack Details & Editor Panel */}
      <div className="stacks-editor-pane">
        {selectedStack || isEditing ? (
          <>
            <div className="stacks-editor-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', minWidth: 0, flex: '1 1 180px' }}>
                {isEditing ? (
                  <input
                    type="text"
                    name="stack_name"
                    autoComplete="off"
                    value={stackName}
                    onChange={(e) => setStackName(e.target.value)}
                    placeholder="Stack Name"
                    aria-label="Stack Name"
                    className="input"
                    style={{ maxWidth: 260, fontWeight: 600 }}
                  />
                ) : (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                      <h2 className="drawer-title">{selectedStack?.name}</h2>
                      <span className={`badge ${selectedSource === 'discovered' ? 'badge-neutral' : 'badge-accent'}`}>
                        {selectedSource === 'discovered' ? 'Discovered' : 'Portly'}
                      </span>
                    </div>
                    <div className="drawer-subtitle">
                      Status:{' '}
                      <strong style={{ color: selectedStack?.status === 'running' ? 'var(--success)' : 'var(--muted)' }}>
                        {selectedStack?.status.toUpperCase()}
                      </strong>
                      {selectedStack?.working_dir ? ` · ${selectedStack.working_dir}` : ''}
                    </div>
                  </div>
                )}
              </div>

              {!readOnly && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={handleCancelEdit}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={preflightChecking}
                        onClick={handleRunPreflight}
                      >
                        {preflightChecking ? 'Validating…' : 'Preflight Validate'}
                      </button>
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={saving}
                        onClick={() => handleSaveStack(false)}
                      >
                        {saving ? 'Saving…' : 'Save Stack'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => setIsEditing(true)}
                      >
                        Edit YAML
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={executingAction !== null || (safeMode && !onUnlockAndRun)}
                        title={safeMode ? 'Safe Mode locked — unlock to control stack' : 'Deploy stack (docker compose up -d)'}
                        onClick={() => handleStackAction('up')}
                      >
                        {executingAction === 'up' ? 'Deploying…' : 'Deploy (Up -d)'}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={executingAction !== null || (safeMode && !onUnlockAndRun)}
                        title={safeMode ? 'Safe Mode locked — unlock to restart stack' : 'Restart stack'}
                        onClick={() => handleStackAction('restart')}
                      >
                        Restart
                      </button>
                      <button
                        type="button"
                        className="btn-danger btn-sm"
                        disabled={executingAction !== null || (safeMode && !onUnlockAndRun)}
                        title={safeMode ? 'Safe Mode locked — unlock to stop stack' : 'Stop stack (down)'}
                        onClick={() => {
                          if (safeMode) {
                            handleStackAction('down');
                            return;
                          }
                          setShowDownConfirm(true);
                        }}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        className="btn-icon btn-sm is-ghost"
                        title="Delete Stack"
                        aria-label="Delete Stack"
                        onClick={() => setShowDeleteConfirm(true)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {preflightResult && (
              <div className={`inspector-banner ${preflightResult.has_collision ? 'is-danger' : 'is-success'}`}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>
                    {preflightResult.has_collision ? (
                      <>
                        <Icon name="warning" size={13} color="var(--danger)" />{' '}
                        {preflightResult.collisions.length} Port Collision(s) Detected:
                      </>
                    ) : (
                      <>
                        <Icon name="check" size={13} color="var(--success)" /> All Declared Ports Available!
                      </>
                    )}
                  </div>
                  {preflightResult.has_collision && (
                    <div className="drawer-subtitle" style={{ marginTop: 'var(--space-1)' }}>
                      {preflightResult.collisions.map((c) => `Port :${c.port} (${c.conflict_with})`).join(' · ')}
                    </div>
                  )}
                </div>
                {preflightResult.has_collision && isEditing && !readOnly && (
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => handleSaveStack(true)}
                  >
                    Force Save Anyway
                  </button>
                )}
              </div>
            )}

            <div className="field-group" style={{ flex: 1 }}>
              <label htmlFor="stacks-yaml-editor" className="field-label">
                {selectedStack?.config_file || 'docker-compose.yml definition'}
              </label>
              <textarea
                id="stacks-yaml-editor"
                value={stackYaml}
                onChange={(e) => setStackYaml(e.target.value)}
                aria-label="docker-compose.yml definition"
                readOnly={!isEditing}
                rows={14}
                className="stacks-yaml-editor"
              />
            </div>

            {executionOutput && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="field-label">Execution Terminal Output:</span>
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => setExecutionOutput(null)}
                  >
                    <Icon name="x" size={11} /> Clear
                  </button>
                </div>
                <div className="inspector-terminal" style={{ maxHeight: 180, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
                  {executionOutput}
                </div>
              </div>
            )}
          </>
        ) : (
          <EmptyState
            variant="empty"
            title="Select a stack"
            message="Choose a stack from the directory on the left or create a new Compose stack."
          />
        )}
      </div>

      <ConfirmDialog
        isOpen={showDownConfirm}
        title={`Stop & Remove Stack '${selectedStack?.name}'?`}
        message={`Are you sure you want to run down on stack '${selectedStack?.name}'? All containers in this stack will be stopped and removed.`}
        confirmLabel="Run Compose Down"
        isDanger={true}
        onConfirm={() => {
          setShowDownConfirm(false);
          void runStackAction('down');
        }}
        onCancel={() => setShowDownConfirm(false)}
      />

      <ConfirmDialog
        isOpen={showDeleteConfirm}
        title={`Delete Stack '${selectedStack?.name}'`}
        message={`Are you sure you want to remove the Compose definition for '${selectedStack?.name}'? Running containers must be stopped first.`}
        confirmLabel="Delete Stack"
        isDanger={true}
        onConfirm={confirmDeleteStack}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </div>
  );
};
