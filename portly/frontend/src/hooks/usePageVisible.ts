import { useEffect, useState } from 'react';

function readVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

/** Returns true while the browser tab/page is visible; pauses background listeners when hidden. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState<boolean>(readVisible);

  useEffect(() => {
    const onChange = () => setVisible(readVisible());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  return visible;
}
