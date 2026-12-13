import React, { useEffect } from 'react';
import { BUBBLE_TYPES } from '../../shared/constants';
import type { BubbleType } from '../../shared/types';
import { playNewBublFoundSound } from '../services/soundEffects';

/**
 * "A new bubl found you": a small bubble floats in for each newly earned type, one at a time.
 * It plays the type's sky mood once as a preview, and the person lets it drift in.
 */
export const NewBublFound: React.FC<{
  types: BubbleType[];
  onPreview: (type: BubbleType) => void;
  onSeen: (type: BubbleType) => void;
}> = ({ types, onPreview, onSeen }) => {
  const current = types[0];
  const def = BUBBLE_TYPES.find((t) => t.id === current);

  useEffect(() => {
    if (!current) return;
    playNewBublFoundSound();
    const preview = setTimeout(() => onPreview(current), 700);
    return () => clearTimeout(preview);
  }, [current]);

  if (!current || !def) return null;

  return (
    <div className="fixed inset-x-0 bottom-6 z-[70] flex justify-center px-4 pointer-events-none">
      <div
        role="status"
        className="pointer-events-auto w-full max-w-sm rounded-3xl bg-white/85 backdrop-blur-md border border-white shadow-[0_12px_40px_-12px_rgba(120,110,160,0.35)] p-5 animate-fade-in"
      >
        <div className="flex items-start gap-4">
          <div
            className="shrink-0 w-14 h-14 rounded-full animate-float-slow relative"
            style={{
              background: `radial-gradient(circle at 32% 28%, rgba(255,255,255,0.95), ${def.color}55 45%, ${def.color}aa 100%)`,
              boxShadow: `0 0 24px ${def.color}55, inset 0 0 12px rgba(255,255,255,0.6)`
            }}
          >
            <span className="absolute left-3 top-2.5 w-3 h-2 rounded-full bg-white/80 rotate-[-25deg]" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-stone-400 font-medium">A new bubl found you</p>
            <h3 className="text-base font-semibold text-stone-900">{def.name}</h3>
            <p className="text-xs text-stone-500 mt-0.5">{def.tagline}</p>
            <p className="text-xs text-stone-600 mt-2 leading-relaxed">{def.description}</p>
          </div>
        </div>
        <div className="flex justify-end mt-4">
          <button
            type="button"
            onClick={() => onSeen(current)}
            className="px-4 py-2 rounded-full text-xs font-medium bg-stone-900 text-white hover:bg-stone-800 transition-colors"
          >
            Let it drift in
          </button>
        </div>
      </div>
    </div>
  );
};
