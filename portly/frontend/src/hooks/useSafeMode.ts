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

  const toggleSafeMode = useCallback(async (newVal: boolean, autoRelockSec?: number): Promise<boolean> => {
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
      if (!newVal) {
        notifyRef.current?.warning?.(
          autoRelockSec
            ? `Safe mode disabled for ${Math.floor(autoRelockSec / 60)} minutes.`
            : 'Safe mode disabled indefinitely. Live actions unlocked.',
        );
      } else {
        notifyRef.current?.success?.('Safe mode enabled. Real mutations are locked.');
      }
      return true;
    } catch (err: any) {
      setSafeMode(prev);
      setUnlockCountdown(prevCountdown);
      notifyRef.current?.error?.(`Failed to update safe mode: ${err?.message || 'Network error'}`);
      return false;
    }
  }, []);

  const toggleRef = useRef(toggleSafeMode);
  toggleRef.current = toggleSafeMode;

  useEffect(() => {
    if (safeMode || unlockCountdown === null) return;
    if (unlockCountdown <= 0) {
      void toggleRef.current(true);
      notifyRef.current?.info?.('Safe mode automatically re-locked.');
      return;
    }
    const timer = setInterval(() => {
      setUnlockCountdown((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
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

  const promptAction = useCallback(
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
    promptAction,
    toggleSafeMode,
    unlockAndRun,
    pendingAction,
    cancelPending,
    syncFromStream,
  };
}
