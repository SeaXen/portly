import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { AppItem, Category, PreflightResponse } from '../types';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useToast } from './Toast';
import { Icon } from './Icon';

export interface ParsedAddTarget {
  host: string;
  port: number;
  path?: string;
  https: boolean;
}

export function parseAddTarget(input: string): ParsedAddTarget | null {
  const s = (input || '').trim();
  if (!s) return null;

  if (/^\d+$/.test(s)) {
    const portNum = Number(s);
    if (portNum < 1 || portNum > 65535) return null;
    return { host: 'localhost', port: portNum, https: false };
  }

  const hasScheme = /^https?:\/\//i.test(s);
  if (!hasScheme && !/:\d{1,5}(?:[/?#]|$)/.test(s)) {
    return null;
  }
  try {
    const u = new URL(hasScheme ? s : `http://${s}`);
    const portNum = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
    if (!u.hostname || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }
    const res: ParsedAddTarget = {
      host: u.hostname,
      port: portNum,
      https: u.protocol === 'https:',
    };
    if (hasScheme) {
      res.path = u.pathname || '/';
    }
    return res;
  } catch {
    return null;
  }
}

interface AddAppModalProps {
  onClose: () => void;
  categories: Category[];
  availableApps: AppItem[];
  onAppAdded: () => void;
  initialAdoptApp?: AppItem | null;
}

type AddModalTab = 'custom' | 'process' | 'docker' | 'external' | 'deploy' | 'preflight';

const PRESET_TEMPLATES = [
  { label: 'PostgreSQL', image: 'postgres:16-alpine', name: 'postgres', hostPort: 5432, containerPort: '5432/tcp', env: 'POSTGRES_PASSWORD=postgres' },
  { label: 'Redis', image: 'redis:7-alpine', name: 'redis', hostPort: 6379, containerPort: '6379/tcp', env: '' },
  { label: 'Nginx', image: 'nginx:alpine', name: 'nginx', hostPort: 8080, containerPort: '80/tcp', env: '' },
  { label: 'Uptime Kuma', image: 'louislam/uptime-kuma:1', name: 'uptime-kuma', hostPort: 3001, containerPort: '3001/tcp', env: '' },
  { label: 'Nextcloud', image: 'nextcloud:apache', name: 'nextcloud', hostPort: 8088, containerPort: '80/tcp', env: '' },
];

export const AddAppModal: React.FC<AddAppModalProps> = ({
  onClose,
  categories,
  availableApps,
  onAppAdded,
  initialAdoptApp,
}) => {
  const { success, error, warning } = useToast();
  const [activeTab, setActiveTab] = useState<AddModalTab>('custom');

  const [quickTarget, setQuickTarget] = useState('');

  // Custom Form fields
  const [name, setName] = useState('');
  const [host, setHost] = useState('localhost');
  const [port, setPort] = useState(4000);
  const [categoryId, setCategoryId] = useState('development');
  const [tags, setTags] = useState('internal');
  const [healthPath, setHealthPath] = useState('/health');
  const [healthInterval, setHealthInterval] = useState(30);
  const [expectedStatus, setExpectedStatus] = useState('200,204,301,302');
  const [customHeaders, setCustomHeaders] = useState('');
  const [startCmd, setStartCmd] = useState('');
  const [stopCmd, setStopCmd] = useState('auto');
  const [workdir, setWorkdir] = useState('');
  const [logFile, setLogFile] = useState('');
  const [startOnBoot, setStartOnBoot] = useState(false);
  const [pin, setPin] = useState(true);

  useEffect(() => {
    if (!initialAdoptApp) return;
    let cancelled = false;
    setActiveTab('custom');
    setName(initialAdoptApp.name || initialAdoptApp.process_name || 'Adopted App');
    setPort(initialAdoptApp.port || 3000);
    setHost(initialAdoptApp.bind === '0.0.0.0' ? 'localhost' : initialAdoptApp.bind);
    setStartCmd(initialAdoptApp.cmdline || '');
    setWorkdir(initialAdoptApp.cwd || '');
    setTags('adopted, host');
    setHealthPath('/');

    // List summaries redact cmdline/cwd; fetch full admin detail.
    api
      .getAppDetail(initialAdoptApp.id)
      .then((det) => {
        if (cancelled || !det?.app) return;
        if (det.app.cmdline) setStartCmd(det.app.cmdline);
        if (det.app.cwd) setWorkdir(det.app.cwd);
      })
      .catch(() => {
        // Keep initial fallback values if detail fetch fails
      });

    return () => {
      cancelled = true;
    };
  }, [initialAdoptApp]);

  // Preflight check tab state
  const [preflightMode, setPreflightMode] = useState<'command' | 'compose' | 'ports'>('command');
  const [preflightInput, setPreflightInput] = useState('docker run -d -p 8080:80 -p 3306:3306 nginx');
  const [preflightResult, setPreflightResult] = useState<PreflightResponse | null>(null);
  const [preflightChecking, setPreflightChecking] = useState(false);

  // External URL Form fields
  const [extName, setExtName] = useState('');
  const [extUrl, setExtUrl] = useState('');
  const [extCategory, setExtCategory] = useState('infrastructure');
  const [extTags, setExtTags] = useState('external, lan');

  // Manual Docker Form fields
  const [manualDockerName, setManualDockerName] = useState('');
  const [manualDockerPort, setManualDockerPort] = useState(8080);

  // Deploy Container fields
  const [deployImage, setDeployImage] = useState('redis:7-alpine');
  const [deployName, setDeployName] = useState('my-redis');
  const [deployHostPort, setDeployHostPort] = useState(6379);
  const [deployContainerPort, setDeployContainerPort] = useState('6379/tcp');
  const [deployEnv, setDeployEnv] = useState('');
  const [deployRestart] = useState('unless-stopped');
  const [deploying, setDeploying] = useState(false);
  const [deployPortStatus, setDeployPortStatus] = useState<{ free: boolean; used_by: string } | null>(null);

  // Live debounced port checks
  const [portStatus, setPortStatus] = useState<{ free: boolean; used_by: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const portReqRef = useRef(0);
  const deployPortReqRef = useRef(0);

  useEffect(() => {
    if (activeTab !== 'custom') return;
    if (!port || port <= 0) {
      setPortStatus(null);
      return;
    }
    const req = ++portReqRef.current;
    const timer = setTimeout(async () => {
      try {
        const res = await api.checkPort(port);
        if (req === portReqRef.current) setPortStatus(res);
      } catch {
        if (req === portReqRef.current) setPortStatus(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [port, activeTab]);

  useEffect(() => {
    if (activeTab !== 'deploy') return;
    if (!deployHostPort || deployHostPort <= 0) {
      setDeployPortStatus(null);
      return;
    }
    const req = ++deployPortReqRef.current;
    const timer = setTimeout(async () => {
      try {
        const res = await api.checkPort(deployHostPort);
        if (req === deployPortReqRef.current) setDeployPortStatus(res);
      } catch {
        if (req === deployPortReqRef.current) setDeployPortStatus(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [deployHostPort, activeTab]);

  const handleSelectPreset = (p: (typeof PRESET_TEMPLATES)[0]) => {
    setDeployImage(p.image);
    setDeployName(p.name);
    setDeployHostPort(p.hostPort);
    setDeployContainerPort(p.containerPort);
    setDeployEnv(p.env);
  };

  const handleRunPreflight = async () => {
    if (!preflightInput.trim()) {
      warning('Please provide command, compose yaml, or ports to check.');
      return;
    }
    setPreflightChecking(true);
    setPreflightResult(null);
    try {
      const payload: any = {};
      if (preflightMode === 'command') {
        payload.command = preflightInput.trim();
      } else if (preflightMode === 'compose') {
        payload.compose_content = preflightInput.trim();
      } else {
        const ports = preflightInput
          .split(/[\s,]+/)
          .map((p) => parseInt(p.trim(), 10))
          .filter((p) => !isNaN(p) && p > 0 && p <= 65535);
        if (ports.length === 0) {
          warning('Please enter valid port numbers.');
          setPreflightChecking(false);
          return;
        }
        payload.ports = ports;
      }
      const res = await api.checkPreflight(payload);
      setPreflightResult(res);
      if (res.has_collision) {
        warning(`Preflight detected ${res.collisions.length} port collision(s)!`);
      } else {
        success('Preflight passed! All requested ports are free.');
      }
    } catch (e: any) {
      error(`Preflight check failed: ${e.message}`);
    } finally {
      setPreflightChecking(false);
    }
  };

  const handleDeploySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deployImage.trim() || !deployName.trim()) {
      warning('Container image and name are required.');
      return;
    }
    setDeploying(true);
    try {
      const envObj: Record<string, string> = {};
      deployEnv.split('\n').forEach((line) => {
        const [k, ...v] = line.split('=');
        if (k && k.trim()) {
          envObj[k.trim()] = v.join('=').trim();
        }
      });
      await api.deployContainer({
        image: deployImage.trim(),
        name: deployName.trim(),
        ports: { [deployContainerPort]: deployHostPort },
        env: envObj,
        restart_policy: deployRestart,
      });
      success(`Container '${deployName}' deployed successfully!`);
      onAppAdded();
      onClose();
    } catch (e: any) {
      error(`Deployment failed: ${e.message}`);
    } finally {
      setDeploying(false);
    }
  };

  // Adopt from running host process
  const handleAdoptProcess = async (app: AppItem) => {
    setName(app.name);
    setPort(app.port);
    setHost(app.bind === '0.0.0.0' ? 'localhost' : app.bind);
    setActiveTab('custom');
    try {
      const det = await api.getAppDetail(app.id);
      setWorkdir(det.app.cwd || '');
      setStartCmd(det.app.cmdline || '');
    } catch {
      setWorkdir('');
      setStartCmd('');
    }
  };

  // Adopt from Docker container
  const handleAdoptDocker = (app: AppItem) => {
    setName(app.name);
    setPort(app.port);
    setCategoryId(app.category_id || 'infrastructure');
    setTags(app.tags.join(', ') || 'docker, adopted');
    setActiveTab('custom');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      warning('Please enter an app name.');
      return;
    }
    if (startCmd.trim() || (stopCmd && stopCmd !== 'auto')) {
      warning('Custom commands run in a shell with Portly’s privileges — only use trusted commands.');
    }
    setSubmitting(true);
    try {
      let parsedHeaders: Record<string, string> = {};
      if (customHeaders.trim()) {
        try {
          parsedHeaders = JSON.parse(customHeaders);
        } catch {
          customHeaders.split('\n').forEach((line) => {
            const idx = line.indexOf(':');
            if (idx > 0) {
              const k = line.substring(0, idx).trim();
              const v = line.substring(idx + 1).trim();
              if (k) parsedHeaders[k] = v;
            }
          });
        }
      }

      const customId = `custom_${Date.now()}`;
      await api.saveCustomApp({
        id: customId,
        name: name.trim(),
        host,
        port,
        health_path: healthPath,
        health_interval: healthInterval,
        start_cmd: startCmd || undefined,
        stop_cmd: stopCmd === 'auto' ? undefined : stopCmd,
        workdir: workdir || undefined,
        log_file: logFile || undefined,
        start_on_boot: startOnBoot,
        env: {},
        expected_status: expectedStatus.trim() || '200,204,301,302',
        custom_headers: parsedHeaders,
      });

      await api.patchApp(`custom:${customId}`, {
        category_id: categoryId,
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        pinned: pin,
      });

      success(`App '${name}' saved successfully!`);
      onAppAdded();
      onClose();
    } catch (err: any) {
      error(`Failed to add app: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExternalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extName.trim() || !extUrl.trim()) {
      warning('Please enter both name and URL.');
      return;
    }
    setSubmitting(true);
    try {
      let parsedPort = 80;
      let parsedHost = 'external';
      try {
        const u = new URL(extUrl);
        parsedHost = u.hostname;
        parsedPort = u.port ? parseInt(u.port, 10) : u.protocol === 'https:' ? 443 : 80;
      } catch {
        parsedPort = 80;
      }

      const customId = `custom_ext_${Date.now()}`;
      await api.saveCustomApp({
        id: customId,
        name: extName.trim(),
        host: parsedHost,
        port: parsedPort,
        health_path: '',
        health_interval: 60,
      });

      await api.patchApp(`custom:${customId}`, {
        category_id: extCategory,
        tags: extTags.split(',').map((t) => t.trim()).filter(Boolean),
        url_override: extUrl.trim(),
        pinned: true,
      });

      success(`External URL '${extName}' added!`);
      onAppAdded();
      onClose();
    } catch (err: any) {
      error(`Failed to add external URL: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualDockerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDockerName.trim()) {
      warning('Please enter container name.');
      return;
    }
    setName(manualDockerName.trim());
    setPort(manualDockerPort);
    setCategoryId('infrastructure');
    setTags('docker');
    setActiveTab('custom');
  };

  const dockerApps = availableApps.filter((a) => a.source === 'docker' && !a.port);
  const hasDockerContainers = availableApps.some((a) => a.source === 'docker');
  const hostApps = availableApps.filter((a) => a.source === 'host');
  const containerRef = useFocusTrap<HTMLDivElement>(true, onClose);

  const tabs: Array<{ id: AddModalTab; label: string; icon?: 'bolt' }> = [
    { id: 'custom', label: 'Custom App' },
    { id: 'process', label: 'From Process' },
    { id: 'docker', label: 'From Docker' },
    { id: 'external', label: 'External URL' },
    { id: 'deploy', label: 'Deploy Container' },
    { id: 'preflight', label: 'Preflight Collision Check', icon: 'bolt' },
  ];

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-app-title"
        className="modal-content modal-content--wide"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="modal-header">
          <div>
            <h2 id="add-app-title" className="drawer-title">
              Add Custom App
            </h2>
            <p className="drawer-subtitle">
              Track an app Portly can’t detect, adopt running services, or bookmark external web dashboards.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon btn-sm is-ghost"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        {/* Wrapping Tab Bar */}
        <div className="modal-tabs">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`tab-btn ${activeTab === tab.id ? 'is-active' : ''}`}
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.icon && <Icon name={tab.icon} size={13} />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="modal-body">
          {/* From Host Process */}
          {activeTab === 'process' && (
            <>
              <div className="inspector-section-desc">
                Select a running local process to adopt into Portly management:
              </div>
              {hostApps.length === 0 ? (
                <div className="inspector-section-desc">No host processes discovered yet.</div>
              ) : (
                <div className="modal-list">
                  {hostApps.map((h) => (
                    <div key={h.id} className="modal-list-row">
                      <div>
                        <div>
                          <strong>{h.name}</strong>{' '}
                          <span className="mono-num" style={{ color: 'var(--accent-text)' }}>
                            :{h.port}
                          </span>
                        </div>
                        <div className="field-hint mono-num">
                          PID {h.pid} · {h.bind} · {h.process_name || 'process'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => handleAdoptProcess(h)}
                      >
                        Adopt
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* From Docker Container */}
          {activeTab === 'docker' && (
            <>
              <div className="inspector-section-desc">
                Discovered Docker containers without published ports — adopt them to add management commands:
              </div>
              {dockerApps.length > 0 ? (
                <div className="modal-list">
                  {dockerApps.map((d) => (
                    <div key={d.id} className="modal-list-row">
                      <div>
                        <div>
                          <strong>{d.name}</strong>{' '}
                          <span className="mono-num" style={{ color: 'var(--success)' }}>
                            :{d.port}
                          </span>
                        </div>
                        <div className="field-hint">
                          Image: {d.image || d.container_name} · Status: {d.status}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => handleAdoptDocker(d)}
                      >
                        Adopt
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="inspector-section">
                  <div className="inspector-banner is-warning">
                    {hasDockerContainers
                      ? 'All running containers already have published ports. You can specify a container manually:'
                      : 'No Docker containers without published ports discovered on socket. You can specify a container manually:'}
                  </div>
                  <form onSubmit={handleManualDockerSubmit} className="inspector-actions-row">
                    <input
                      type="text"
                      name="manualDockerName"
                      aria-label="Container name"
                      autoComplete="off"
                      placeholder="Container Name (e.g. postgres-prod)"
                      value={manualDockerName}
                      onChange={(e) => setManualDockerName(e.target.value)}
                      className="input"
                      style={{ flex: 2 }}
                      required
                    />
                    <input
                      type="number"
                      name="manualDockerPort"
                      aria-label="Port"
                      placeholder="Port"
                      value={manualDockerPort}
                      onChange={(e) => setManualDockerPort(parseInt(e.target.value, 10) || 0)}
                      className="input mono-num"
                      style={{ flex: 1 }}
                      required
                    />
                    <button type="submit" className="btn-primary btn-sm">
                      Pre-fill
                    </button>
                  </form>
                </div>
              )}
            </>
          )}

          {/* External URL */}
          {activeTab === 'external' && (
            <form onSubmit={handleExternalSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="inspector-section-desc">
                Add remote web dashboards, NAS portals, router admin pages, or cloud services to Portly:
              </div>
              <div className="field-group">
                <label htmlFor="ext-name" className="field-label">
                  App / Dashboard Name
                </label>
                <input
                  id="ext-name"
                  name="extName"
                  type="text"
                  placeholder="e.g. Synology DSM or Proxmox VE"
                  value={extName}
                  onChange={(e) => setExtName(e.target.value)}
                  autoComplete="off"
                  className="input"
                  required
                />
              </div>
              <div className="field-group">
                <label htmlFor="ext-url" className="field-label">
                  Full Target URL
                </label>
                <input
                  id="ext-url"
                  name="extUrl"
                  type="url"
                  placeholder="https://192.168.1.50:8006 or https://nas.local:5001"
                  value={extUrl}
                  onChange={(e) => setExtUrl(e.target.value)}
                  autoComplete="off"
                  className="input"
                  required
                />
              </div>
              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="ext-category" className="field-label">
                    Category
                  </label>
                  <select
                    id="ext-category"
                    name="extCategory"
                    value={extCategory}
                    onChange={(e) => setExtCategory(e.target.value)}
                    className="select"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="ext-tags" className="field-label">
                    Tags
                  </label>
                  <input
                    id="ext-tags"
                    name="extTags"
                    type="text"
                    value={extTags}
                    onChange={(e) => setExtTags(e.target.value)}
                    autoComplete="off"
                    className="input"
                  />
                </div>
              </div>
              <div className="modal-footer" style={{ padding: '14px 0 0' }}>
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={submitting}>
                  {submitting ? 'Saving…' : 'Add Bookmark'}
                </button>
              </div>
            </form>
          )}

          {/* Custom App Form */}
          {activeTab === 'custom' && (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field-group">
                <label htmlFor="quick-add-target" className="field-label">
                  Quick Target (port, host:port, or URL)
                </label>
                <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <input
                    id="quick-add-target"
                    type="text"
                    className="input mono"
                    value={quickTarget}
                    placeholder="8080, localhost:3000, or https://service:8443/ui"
                    onChange={(e) => {
                      const val = e.target.value;
                      setQuickTarget(val);
                      const parsed = parseAddTarget(val);
                      if (parsed) {
                        setHost(parsed.host);
                        setPort(parsed.port);
                        if (parsed.path) setHealthPath(parsed.path);
                      }
                    }}
                    autoComplete="off"
                  />
                </div>
              </div>
              <div className="form-grid-name">
                <div className="field-group">
                  <label htmlFor="custom-name" className="field-label">
                    Name
                  </label>
                  <input
                    id="custom-name"
                    name="customName"
                    type="text"
                    placeholder="Billing API"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="off"
                    className="input"
                    required
                  />
                </div>
                <div className="field-group">
                  <span className="field-label">Icon</span>
                  <div className="modal-avatar" aria-hidden="true">
                    {(name || 'A').charAt(0).toUpperCase()}
                  </div>
                </div>
              </div>

              <div className="inspector-section-title">Network</div>
              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="custom-host" className="field-label">
                    Host
                  </label>
                  <input
                    id="custom-host"
                    name="customHost"
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    autoComplete="off"
                    className="input"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="custom-port" className="field-label">
                    Port
                  </label>
                  <input
                    id="custom-port"
                    name="customPort"
                    type="number"
                    value={port}
                    onChange={(e) => setPort(parseInt(e.target.value, 10) || 0)}
                    className="input mono-num"
                  />
                </div>
              </div>

              {portStatus && (
                <div
                  aria-live="polite"
                  className={`inspector-banner ${portStatus.free ? 'is-success' : 'is-danger'}`}
                >
                  <span>
                    <Icon name={portStatus.free ? 'check' : 'x'} size={13} />{' '}
                    {portStatus.free
                      ? `Port ${port} is free · opens http://${host}:${port}`
                      : `Port ${port} is in use: ${portStatus.used_by}`}
                  </span>
                </div>
              )}

              <div className="inspector-section-title">Organize</div>
              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="custom-category" className="field-label">
                    Category
                  </label>
                  <select
                    id="custom-category"
                    name="customCategory"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="select"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="custom-tags" className="field-label">
                    Tags (comma-separated)
                  </label>
                  <input
                    id="custom-tags"
                    name="customTags"
                    type="text"
                    placeholder="internal, billing"
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                    autoComplete="off"
                    className="input"
                  />
                </div>
              </div>

              <div className="inspector-section-title">Health Checks &amp; Probing</div>
              <div className="form-grid-health">
                <div className="field-group">
                  <label htmlFor="custom-health-path" className="field-label">
                    Health check path
                  </label>
                  <input
                    id="custom-health-path"
                    name="customHealthPath"
                    autoComplete="off"
                    type="text"
                    placeholder="/health or /"
                    value={healthPath}
                    onChange={(e) => setHealthPath(e.target.value)}
                    className="input"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="custom-health-interval" className="field-label">
                    Interval (sec)
                  </label>
                  <input
                    id="custom-health-interval"
                    name="customHealthInterval"
                    autoComplete="off"
                    type="number"
                    min={5}
                    max={3600}
                    value={healthInterval}
                    onChange={(e) => setHealthInterval(parseInt(e.target.value, 10) || 30)}
                    className="input mono-num"
                  />
                </div>
              </div>
              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="custom-expected-status" className="field-label">
                    Expected status codes (comma-separated)
                  </label>
                  <input
                    id="custom-expected-status"
                    name="customExpectedStatus"
                    autoComplete="off"
                    type="text"
                    placeholder="200,204,301,302"
                    value={expectedStatus}
                    onChange={(e) => setExpectedStatus(e.target.value)}
                    className="input mono-num"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="custom-headers" className="field-label">
                    Custom headers (JSON or KEY: VAL)
                  </label>
                  <input
                    id="custom-headers"
                    name="customHeaders"
                    autoComplete="off"
                    type="text"
                    placeholder="Authorization: Bearer token123"
                    value={customHeaders}
                    onChange={(e) => setCustomHeaders(e.target.value)}
                    className="input"
                  />
                </div>
              </div>

              <div className="inspector-section-title">Run Controls</div>
              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="custom-start-cmd" className="field-label">
                    Start command
                  </label>
                  <input
                    id="custom-start-cmd"
                    name="customStartCmd"
                    type="text"
                    placeholder="npm run start or python app.py"
                    value={startCmd}
                    onChange={(e) => setStartCmd(e.target.value)}
                    autoComplete="off"
                    className="input mono-num"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="custom-stop-cmd" className="field-label">
                    Stop command
                  </label>
                  <input
                    id="custom-stop-cmd"
                    name="customStopCmd"
                    type="text"
                    placeholder="auto (terminate process)"
                    value={stopCmd}
                    onChange={(e) => setStopCmd(e.target.value)}
                    autoComplete="off"
                    className="input mono-num"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="custom-workdir" className="field-label">
                    Working directory
                  </label>
                  <input
                    id="custom-workdir"
                    name="customWorkdir"
                    type="text"
                    placeholder="/opt/my-app"
                    value={workdir}
                    onChange={(e) => setWorkdir(e.target.value)}
                    autoComplete="off"
                    className="input mono-num"
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="custom-log-file" className="field-label">
                    Log file path
                  </label>
                  <input
                    id="custom-log-file"
                    name="customLogFile"
                    type="text"
                    placeholder="/var/log/my-app.log"
                    value={logFile}
                    onChange={(e) => setLogFile(e.target.value)}
                    autoComplete="off"
                    className="input mono-num"
                  />
                </div>
              </div>

              <div className="inspector-actions-row">
                <label className="status-pill" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    name="startOnBoot"
                    checked={startOnBoot}
                    onChange={(e) => setStartOnBoot(e.target.checked)}
                    className="checkbox"
                  />
                  <span>Start on boot</span>
                </label>
                <label className="status-pill" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    name="pin"
                    checked={pin}
                    onChange={(e) => setPin(e.target.checked)}
                    className="checkbox"
                  />
                  <span>Pin to favorites</span>
                </label>
              </div>

              <div className="modal-footer" style={{ padding: '14px 0 0', justifyContent: 'space-between' }}>
                <span className="field-hint">Saved to your Portly SQLite store.</span>
                <div className="inspector-actions-row">
                  <button type="button" className="btn-secondary" onClick={onClose}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={submitting}>
                    {submitting ? 'Adding…' : 'Add App'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Deploy Container */}
          {activeTab === 'deploy' && (
            <form onSubmit={handleDeploySubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="inspector-section-desc">
                Launch a new container directly from Docker registry with custom port bindings and automatic conflict checking:
              </div>

              <div className="field-group">
                <span className="field-label">1-Click Quick Deploy Templates</span>
                <div className="inspector-actions-row">
                  {PRESET_TEMPLATES.map((tmpl) => (
                    <button
                      key={tmpl.name}
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => handleSelectPreset(tmpl)}
                    >
                      + {tmpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="deploy-image" className="field-label">
                    Image Tag (e.g. redis:7-alpine, postgres:16)
                  </label>
                  <input
                    id="deploy-image"
                    name="deploy_image"
                    autoComplete="off"
                    type="text"
                    required
                    placeholder="e.g. redis:7-alpine"
                    value={deployImage}
                    onChange={(e) => setDeployImage(e.target.value)}
                    className="input"
                  />
                </div>

                <div className="field-group">
                  <label htmlFor="deploy-name" className="field-label">
                    Container Name
                  </label>
                  <input
                    id="deploy-name"
                    name="deploy_name"
                    autoComplete="off"
                    type="text"
                    required
                    placeholder="e.g. my-redis"
                    value={deployName}
                    onChange={(e) => setDeployName(e.target.value)}
                    className="input"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="field-group">
                  <label htmlFor="deploy-host-port" className="field-label">
                    Host Port
                  </label>
                  <input
                    id="deploy-host-port"
                    name="deploy_host_port"
                    autoComplete="off"
                    type="number"
                    required
                    value={deployHostPort}
                    onChange={(e) => setDeployHostPort(parseInt(e.target.value, 10) || 0)}
                    className="input mono-num"
                  />
                  {deployPortStatus && (
                    <div
                      aria-live="polite"
                      className={`inspector-banner ${deployPortStatus.free ? 'is-success' : 'is-danger'}`}
                    >
                      <span>
                        <Icon name={deployPortStatus.free ? 'check' : 'x'} size={13} />{' '}
                        {deployPortStatus.free
                          ? 'Port is free to bind'
                          : `Port conflict: ${deployPortStatus.used_by}`}
                      </span>
                    </div>
                  )}
                </div>

                <div className="field-group">
                  <label htmlFor="deploy-container-port" className="field-label">
                    Container Port / Protocol
                  </label>
                  <input
                    id="deploy-container-port"
                    name="deploy_container_port"
                    autoComplete="off"
                    type="text"
                    required
                    placeholder="e.g. 80/tcp or 6379/tcp"
                    value={deployContainerPort}
                    onChange={(e) => setDeployContainerPort(e.target.value)}
                    className="input mono-num"
                  />
                </div>
              </div>

              <div className="field-group">
                <label htmlFor="deploy-env" className="field-label">
                  Environment Variables (KEY=VALUE, one per line)
                </label>
                <textarea
                  id="deploy-env"
                  rows={3}
                  placeholder="FOO=bar&#10;PORT=80"
                  value={deployEnv}
                  onChange={(e) => setDeployEnv(e.target.value)}
                  className="textarea mono-num"
                />
              </div>

              <div className="modal-footer" style={{ padding: '14px 0 0' }}>
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={deploying || (deployPortStatus !== null && !deployPortStatus.free)}
                >
                  {deploying ? 'Deploying Container…' : 'Deploy Container'}
                </button>
              </div>
            </form>
          )}

          {/* Preflight Collision Check */}
          {activeTab === 'preflight' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="inspector-section-desc">
                Preflight checks validate whether ports declared in a <code>docker run</code> command, a <code>docker-compose.yml</code> file, or a list of ports are available before launching.
              </div>

              <div className="segmented" role="group" aria-label="Preflight input mode">
                {(['command', 'compose', 'ports'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`segmented-btn ${preflightMode === m ? 'is-active' : ''}`}
                    onClick={() => {
                      setPreflightMode(m);
                      setPreflightResult(null);
                      if (m === 'command') setPreflightInput('docker run -d -p 8080:80 -p 5432:5432 postgres');
                      else if (m === 'compose') {
                        setPreflightInput(
                          'version: "3.8"\nservices:\n  web:\n    image: nginx\n    ports:\n      - "8080:80"\n  db:\n    image: redis\n    ports:\n      - "6379:6379"',
                        );
                      } else setPreflightInput('3000, 5432, 6379, 8080');
                    }}
                  >
                    {m === 'command' ? 'Docker Run Command' : m === 'compose' ? 'Docker Compose YAML' : 'Port List'}
                  </button>
                ))}
              </div>

              <div
                className="modal-dropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files[0];
                  if (file) {
                    const reader = new FileReader();
                    reader.onload = (event) => {
                      const text = event.target?.result as string;
                      if (text) {
                        setPreflightMode('compose');
                        setPreflightInput(text);
                        success(`Loaded '${file.name}' into Preflight!`);
                      }
                    };
                    reader.readAsText(file);
                  }
                }}
              >
                <div className="inspector-section-header">
                  <label htmlFor="preflight-input" className="field-label">
                    {preflightMode === 'command'
                      ? 'Command Line Invocation'
                      : preflightMode === 'compose'
                      ? 'Compose YAML Definition (or drop .yml file here)'
                      : 'Comma or Space-separated Ports'}
                  </label>
                  <span className="field-hint">Drag &amp; drop .yml file supported</span>
                </div>
                <textarea
                  id="preflight-input"
                  rows={6}
                  value={preflightInput}
                  onChange={(e) => setPreflightInput(e.target.value)}
                  className="textarea mono-num"
                  placeholder={preflightMode === 'command' ? 'docker run -p 8080:80 …' : 'services:\n  …'}
                />
              </div>

              <div className="inspector-actions-row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={preflightChecking}
                  onClick={handleRunPreflight}
                >
                  {preflightChecking ? 'Checking Collisions…' : 'Run Preflight Check'}
                </button>
              </div>

              {preflightResult && (
                <div className="inspector-section">
                  <div
                    className={`inspector-banner ${
                      preflightResult.has_collision ? 'is-danger' : 'is-success'
                    }`}
                  >
                    <span>
                      <Icon name={preflightResult.has_collision ? 'warning' : 'check'} size={16} />{' '}
                      {preflightResult.has_collision
                        ? `${preflightResult.collisions.length} Port Collision(s) Detected!`
                        : 'All Requested Ports Available!'}
                    </span>
                  </div>

                  {preflightResult.has_collision ? (
                    <div className="modal-list">
                      {preflightResult.collisions.map((col, idx) => {
                        const detail = preflightResult.details?.find(
                          (d) => d.requested_port === col.port,
                        );
                        const suggested = detail?.suggested_port;

                        return (
                          <div key={idx} className="modal-list-row">
                            <div className="inspector-actions-row">
                              <span className="badge badge-danger badge-mono">
                                Port {col.port}/{col.proto || 'tcp'}
                              </span>
                              <span>
                                Bound by: <strong>{col.service_name || col.owner || 'Unknown Socket'}</strong>
                              </span>
                              <span className="field-hint">Source: {col.source || 'host'}</span>
                            </div>

                            {suggested && (
                              <button
                                type="button"
                                className="btn-secondary btn-xs"
                                title={`Replace port ${col.port} with free port ${suggested}`}
                                onClick={() => {
                                  const oldP = String(col.port);
                                  const newP = String(suggested);
                                  const portRegex = new RegExp(`(^|[^0-9])${oldP}(?![0-9])`, 'g');
                                  setPreflightInput((prev) => prev.replace(portRegex, `$1${newP}`));
                                  success(`Remapped port ${oldP} -> ${newP}! Click Preflight to re-verify.`);
                                }}
                              >
                                Use Free :{suggested} →
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="inspector-section-desc">
                      Checked {preflightResult.checked_ports.length} port(s):{' '}
                      {preflightResult.checked_ports.join(', ')}. No socket or container conflicts found.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AddAppModal;
