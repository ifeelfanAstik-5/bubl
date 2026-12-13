import { useEffect, useState } from 'react';

/**
 * Calm preferences: sound on or off (kept on this device), and whether the person's
 * system asks for reduced motion. Moods and sounds read these before playing.
 */
const MUTE_KEY = 'bubl_sound_muted';
const listeners = new Set<(muted: boolean) => void>();

export function isMuted(): boolean {
  return typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
}

export function setMuted(muted: boolean): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  listeners.forEach((fn) => fn(muted));
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function useMuted(): [boolean, (muted: boolean) => void] {
  const [muted, setState] = useState(isMuted);
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return [muted, setMuted];
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}
