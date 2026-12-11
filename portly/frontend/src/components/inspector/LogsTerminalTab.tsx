import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import type { AppItem, CommandExecResponse } from '../../types';
import { parseAnsiToReact } from '../../utils/ansi';
import { Icon } from '../Icon';
import { useToast } from '../Toast';
import { copyToClipboard } from './inspectorUtils';

export interface LogsTerminalTabProps {
  app: AppItem;
  safeMode: boolean;
  readOnly: boolean;
}

const EXEC_PRESETS = ['ps aux', 'df -h', 'free -m', 'uptime', 'netstat -tuln', 'uname -a'];

export const LogsTerminalTab: React.FC<LogsTerminalTabProps> = ({
  app,
  safeMode,
  readOnly,
}) => {
  const { success, error, warning } = useToast();
  const [logs, setLogs] = useState<string[]>([]);
  const [logFilter, setLogFilter] = useState('');
  const [isRegexFilter, setIsRegexFilter] = useState(false);
  const [logLevel, setLogLevel] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [wrapLogs, setWrapLogs] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [scrollPaused, setScrollPaused] = useState(false);

  const [execCmd, setExecCmd] = useState('ps aux');
  const [execRes, setExecRes] = useState<CommandExecResponse | null>(null);
  const [executing, setExecuting] = useState(false);

  const logContainerRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadLogs = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const res = await api.getAppLogs(app.id, 500, controller.signal);
      if (!controller.signal.aborted) {
        setLogs(res.lines || []);
      }
    } catch {
      if (!controller.signal.aborted) {
        setLogs(['Failed to fetch logs.']);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        inFlightRef.current = false;
      }
    }
  }, [app.id]);

  useEffect(() => {
    void loadLogs();
    return () => {
      abortControllerRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [loadLogs]);

  useEffect(() => {
    if (!autoFollow) {
      return;
    }
    const interval = setInterval(() => {
      void loadLogs();
    }, 2500);
    return () => {
      clearInterval(interval);
      abortControllerRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [autoFollow, loadLogs]);

  useEffect(() => {
    if (autoFollow && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs, autoFollow]);

  const handleLogScroll = () => {
    if (!logContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = logContainerRef.current;
    const isNearBottom = scrollHeight - scrollTop - clientHeight <= 45;
    if (!isNearBottom && autoFollow) {
      setAutoFollow(false);
      setScrollPaused(true);
    } else if (isNearBottom && scrollPaused) {
      setScrollPaused(false);
    }
  };

  // Compile regex at most once per query change
  const compiledFilter = useMemo<{
    regex: RegExp | null;
    error: string | null;
    lowerQuery: string;
  }>(() => {
    if (!logFilter) {
      return { regex: null, error: null, lowerQuery: '' };
    }
    if (!isRegexFilter) {
      return { regex: null, error: null, lowerQuery: logFilter.toLowerCase() };
    }
    try {
      return { regex: new RegExp(logFilter, 'i'), error: null, lowerQuery: '' };
    } catch (e: any) {
      return {
        regex: null,
        error: e?.message || 'Invalid regular expression',
        lowerQuery: '',
      };
    }
  }, [isRegexFilter, logFilter]);

  const filteredLogs = useMemo(() => {
    if (compiledFilter.error) return [];
    return logs.filter((line) => {
      if (logFilter) {
        if (isRegexFilter) {
          if (compiledFilter.regex && !compiledFilter.regex.test(line)) return false;
        } else if (!line.toLowerCase().includes(compiledFilter.lowerQuery)) {
          return false;
        }
      }
      if (logLevel === 'all') return true;
      const lower = line.toLowerCase();
      if (logLevel === 'info') return lower.includes('info');
      if (logLevel === 'warn') return lower.includes('warn');
      if (logLevel === 'error') {
        return lower.includes('error') || lower.includes('err') || lower.includes('fail');
      }
      return true;
    });
  }, [logs, logFilter, isRegexFilter, compiledFilter, logLevel]);

  const handleCopyLogs = async () => {
    const ok = await copyToClipboard(logs.join('\n'));
    if (ok) success('Copied logs to clipboard.');
    else error('Could not copy logs.');
  };

  const handleDownloadLogs = () => {
    const blob = new Blob([logs.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${app.name.toLowerCase().replace(/\s+/g, '-')}-logs.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunExec = async (cmdToRun?: string) => {
    if (readOnly) {
      warning('Viewer access is read-only.');
      return;
    }
    const cmd = (cmdToRun ?? execCmd).trim();
    if (!cmd) return;
    setExecuting(true);
    try {
      const res = await api.execContainerCommand(app.id, cmd, 10);
      setExecRes(res);
      if (res.exit_code === 0) {
        success(`Executed in ${res.duration_ms}ms`);
      } else {
        warning(`Command exited with code ${res.exit_code}`);
      }
    } catch (e: any) {
      error(`Execution failed: ${e.message}`);
    } finally {
      setExecuting(false);
    }
  };

  return (
    <>
      <div className="inspector-log-toolbar">
        <div className="search-field" style={{ flex: '1 1 180px' }}>
          <input
            type="text"
            name="logFilter"
            aria-label="Filter logs"
            autoComplete="off"
            placeholder={isRegexFilter ? 'Regex pattern…' : 'Filter logs…'}
            value={logFilter}
            onChange={(e) => setLogFilter(e.target.value)}
          />
        </div>

        <button
          type="button"
          className={`btn-secondary btn-sm mono-num ${isRegexFilter ? 'badge-accent' : ''}`}
          aria-label="Toggle regex filter"
          aria-pressed={isRegexFilter}
          title={isRegexFilter ? 'Regular Expression ON' : 'Toggle Regular Expression'}
          onClick={() => setIsRegexFilter((prev) => !prev)}
        >
          .*
        </button>

        <div className="segmented" role="group" aria-label="Log severity filter">
          {(['all', 'info', 'warn', 'error'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`segmented-btn ${logLevel === lvl ? 'is-active' : ''}`}
              onClick={() => setLogLevel(lvl)}
            >
              {lvl.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="inspector-log-toolbar">
        <label className="status-pill" style={{ cursor: 'pointer' }}>
          <span>Follow</span>
          <span className="portly-toggle">
            <input
              type="checkbox"
              role="switch"
              aria-label="Auto-follow logs"
              checked={autoFollow}
              onChange={(e) => {
                setAutoFollow(e.target.checked);
                if (e.target.checked) setScrollPaused(false);
              }}
            />
            <span className="toggle-slider" />
          </span>
        </label>

        <button
          type="button"
          className={`btn-secondary btn-sm ${wrapLogs ? 'badge-accent' : ''}`}
          aria-pressed={wrapLogs}
          onClick={() => setWrapLogs((prev) => !prev)}
        >
          Wrap
        </button>

        <button type="button" className="btn-secondary btn-sm" onClick={handleCopyLogs}>
          Copy All
        </button>

        <button
          type="button"
          className="btn-secondary btn-sm"
          aria-label="Download logs"
          onClick={handleDownloadLogs}
        >
          Download
        </button>

        <button
          type="button"
          className="btn-ghost btn-sm"
          aria-label="Clear log view"
          onClick={() => setLogs([])}
        >
          Clear
        </button>
      </div>

      {compiledFilter.error && (
        <div className="inspector-banner is-danger" role="alert">
          <span>
            <Icon name="warning" size={14} /> Regex error: {compiledFilter.error}
          </span>
        </div>
      )}

      <div className="inspector-log-wrap">
        <div
          ref={logContainerRef}
          onScroll={handleLogScroll}
          className={`inspector-log-viewer ${wrapLogs ? 'is-wrap' : 'is-nowrap'}`}
        >
          {filteredLogs.length === 0 ? (
            <div className="inspector-log-empty">No logs matching current filter.</div>
          ) : (
            filteredLogs.map((line, idx) => {
              // eslint-disable-next-line no-control-regex -- ANSI escape sequences are intentional here.
              const hasAnsi = /(?:\x1b|\u001b)\[/.test(line);
              const lower = line.toLowerCase();
              const lineClass =
                lower.includes('error') || lower.includes('fail')
                  ? 'is-error'
                  : lower.includes('warn')
                  ? 'is-warn'
                  : '';

              return (
                <div key={idx} className={`inspector-log-line ${lineClass}`}>
                  <span className="inspector-log-num">{idx + 1}</span>
                  <span>{hasAnsi ? parseAnsiToReact(line) : line}</span>
                </div>
              );
            })
          )}
        </div>

        {scrollPaused && (
          <button
            type="button"
            className="btn-secondary btn-sm inspector-log-resume"
            onClick={() => {
              setAutoFollow(true);
              setScrollPaused(false);
              if (logContainerRef.current) {
                logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
              }
            }}
          >
            <Icon name="pause" size={12} /> Auto-scroll paused · Resume
          </button>
        )}
      </div>

      {app.source === 'docker' && (
        <div className="inspector-terminal">
          <div className="inspector-section-header">
            <span className="inspector-section-title">Container Exec Console</span>
            {safeMode && (
              <span className="badge badge-success">Safe Mode: Read-only diagnostics</span>
            )}
          </div>

          <div className="inspector-actions-row">
            {EXEC_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="btn-secondary btn-xs mono-num"
                disabled={readOnly || executing}
                onClick={() => {
                  setExecCmd(preset);
                  void handleRunExec(preset);
                }}
              >
                {preset}
              </button>
            ))}
          </div>

          <form
            className="inspector-actions-row"
            onSubmit={(e) => {
              e.preventDefault();
              void handleRunExec();
            }}
          >
            <input
              type="text"
              name="execCmd"
              aria-label="Command to execute"
              className="input mono-num"
              style={{ flex: 1 }}
              value={execCmd}
              onChange={(e) => setExecCmd(e.target.value)}
              disabled={readOnly}
              placeholder="Enter command inside container…"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              type="submit"
              className="btn-primary btn-sm"
              disabled={readOnly || executing}
            >
              {executing ? 'Running…' : 'Execute'}
            </button>
          </form>

          {execRes && (
            <div className="code-surface panel-body">
              <div className="inspector-section-header" style={{ marginBottom: 8 }}>
                <span className="mono-num">$ {execRes.command}</span>
                <span className="inspector-actions-row">
                  <span className="inspector-stat-meta mono-num">{execRes.duration_ms}ms</span>
                  <span
                    className={`badge mono-num ${
                      execRes.exit_code === 0 ? 'badge-success' : 'badge-danger'
                    }`}
                  >
                    Exit: {execRes.exit_code}
                  </span>
                </span>
              </div>
              <pre className="inspector-code-block" tabIndex={0}>{execRes.output || '(No output)'}</pre>
            </div>
          )}
        </div>
      )}
    </>
  );
};

export default LogsTerminalTab;
