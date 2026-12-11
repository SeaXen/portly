import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';

export interface PendingSafeModeAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface SafeModeNotifier {
  success?: (msg: string) => void;
  warning?: (msg: string) => void;
  error?: (msg: string) => void;
  info?: (msg: string) => void;
}

export interface UseSafeModeOptions {
  initialSafeMode?: boolean;
  readOnly?: boolean;
  onNotify?: SafeModeNotifier;
}

export function useSafeMode(options: UseSafeModeOptions = {}) {
  const { initialSafeMode = true, readOnly = false, onNotify } = options;

  const [safeMode, setSafeMode] = useState<boolean>(initialSafeMode);
  const [unlockCountdown, setUnlockCountdown] = useState<number | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingSafeModeAction | null>(null);

  const safeModeRef = useRef(safeMode);
  safeModeRef.current = safeMode;
  const countdownRef = useRef(unlockCountdown);
  countdownRef.current = unlockCountdown;
  const pendingRef = useRef(pendingAction);
  pendingRef.current = pendingAction;
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  const toggleSafeMode = useCallback(
    async (
      newVal: boolean,
      autoRelockSec?: number,
      opts?: { silent?: boolean; keepCountdownNullOnError?: boolean },
    ): Promise<boolean> => {
      const prev = safeModeRef.current;
      const prevCountdown = countdownRef.current;

      setSafeMode(newVal);
      if (!newVal && autoRelockSec) {
        setUnlockCountdown(autoRelockSec);
      } else {
        setUnlockCountdown(null);
      }

      try {
        await api.updateSettings({
          safe_mode: String(newVal),
          auto_relock_seconds: String(autoRelockSec ?? 0),
        });
        if (!opts?.silent) {
          if (!newVal) {
            notifyRef.current?.warning?.(
              autoRelockSec
                ? `Safe mode disabled for ${Math.floor(autoRelockSec / 60)} minutes.`
                : 'Safe mode disabled indefinitely. Live actions unlocked.',
            );
          } else {
            notifyRef.current?.success?.('Safe mode enabled. Real mutations are locked.');
          }
        }
        return true;
      } catch (err: any) {
        setSafeMode(prev);
        setUnlockCountdown(opts?.keepCountdownNullOnError ? null : prevCountdown);
        notifyRef.current?.error?.(`Failed to update safe mode: ${err?.message || 'Network error'}`);
        return false;
      }
    },
    [],
  );

  const autoRelock = useCallback(async () => {
    const ok = await toggleSafeMode(true, undefined, {
      silent: true,
      keepCountdownNullOnError: true,
    });
    if (ok) {
      notifyRef.current?.info?.('Safe mode automatically re-locked.');
    }
  }, [toggleSafeMode]);

  const autoRelockRef = useRef(autoRelock);
  autoRelockRef.current = autoRelock;

  const isCountingDown = !safeMode && unlockCountdown !== null && unlockCountdown > 0;

  useEffect(() => {
    if (!isCountingDown) return;
    const timer = setInterval(() => {
      setUnlockCountdown((prev) => (prev !== null && prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [safeMode, isCountingDown]);

  useEffect(() => {
    if (safeMode || unlockCountdown !== 0) return;
    setUnlockCountdown(null);
    void autoRelockRef.current();
  }, [safeMode, unlockCountdown]);

  const syncFromStream = useCallback(
    (streamSafeMode?: boolean | null, remainingSec?: number | null) => {
      if (typeof streamSafeMode === 'boolean') {
        setSafeMode(streamSafeMode);
        if (streamSafeMode) {
          setUnlockCountdown(null);
        } else if (remainingSec !== undefined) {
          setUnlockCountdown(remainingSec);
        }
      }
    },
    [],
  );

  const requestAction = useCallback(
    (label: string, run: () => void | Promise<void>): boolean => {
      if (readOnly) {
        notifyRef.current?.warning?.('Viewer access is read-only.');
        return false;
      }
      if (!safeModeRef.current) {
        void run();
        return true;
      }
      setPendingAction({ label, run });
      return false;
    },
    [readOnly],
  );

  const cancelPending = useCallback(() => {
    setPendingAction(null);
  }, []);

  const unlockAndRun = useCallback(
    async (autoRelockSec: number = 300): Promise<boolean> => {
      const pending = pendingRef.current;
      const unlocked = await toggleSafeMode(false, autoRelockSec);
      if (!unlocked) return false;
      setPendingAction(null);
      if (pending) {
        await pending.run();
      }
      return true;
    },
    [toggleSafeMode],
  );

  return {
    safeMode,
    setSafeMode,
    unlockCountdown,
    requestAction,
    promptAction: requestAction,
    toggleSafeMode,
    unlockAndRun,
    pendingAction,
    cancelPending,
    syncFromStream,
  };
}
