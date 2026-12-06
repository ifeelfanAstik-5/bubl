import React from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Lock } from 'lucide-react';
import { BUBBLE_TYPES } from '../../../../shared/constants';
import type { BubbleType } from '../../../types';

interface StepStarterTypesProps {
  selected: BubbleType[];
  onChange: (types: BubbleType[]) => void;
  onNext: () => void;
  onBack: () => void;
  isSubmitting: boolean;
  error?: string | null;
}

const TYPE_ICONS: Record<string, string> = {
  thought: '💭',
  echo: '🫧',
  resonance: '✨',
  lantern: '🏮',
  ember: '🔥',
  haiku: '🪶'
};

/** Choose 1–2 starter bubble types. The others are shown with how they are earned. */
export const StepStarterTypes: React.FC<StepStarterTypesProps> = ({
  selected,
  onChange,
  onNext,
  onBack,
  isSubmitting,
  error
}) => {
  const toggle = (id: BubbleType) => {
    if (selected.includes(id)) {
      if (selected.length > 1) onChange(selected.filter((t) => t !== id));
    } else if (selected.length < 2) {
      onChange([...selected, id]);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in text-stone-800">
      <div className="text-center space-y-1">
        <h2 className="text-xl font-serif font-bold text-stone-900 tracking-tight">Your Bubble Types</h2>
        <p className="text-xs text-stone-500 max-w-sm mx-auto">
          Pick the kinds of bubbles you want to blow. You can change these later in your profile.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {BUBBLE_TYPES.map((type) => {
          const isStarter = type.isStarterChoice;
          const isSelected = selected.includes(type.id);
          return (
            <button
              key={type.id}
              type="button"
              disabled={!isStarter}
              onClick={() => toggle(type.id)}
              className={`p-3.5 rounded-2xl border text-left transition-all ${
                isStarter ? 'bg-white hover:border-stone-400' : 'bg-stone-100/60 cursor-default'
              } ${isSelected ? 'border-stone-900 ring-1 ring-stone-900/10 shadow-sm' : 'border-stone-200/80'} ${
                isStarter ? '' : 'opacity-70'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="flex items-center gap-2 font-semibold text-xs text-stone-900">
                  <span className="text-base">{TYPE_ICONS[type.id]}</span>
                  {type.name}
                </span>
                {isSelected ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : !isStarter ? (
                  <Lock className="w-3.5 h-3.5 text-stone-400" />
                ) : null}
              </div>
              <p className="text-xs text-stone-600 leading-snug">{type.description}</p>
              {!isStarter && <p className="mt-1.5 text-[10px] font-mono text-stone-400">{type.unlockRequirement}</p>}
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 pt-3 border-t border-stone-200">
        <button
          type="button"
          onClick={onBack}
          className="px-5 py-3 rounded-2xl bg-stone-100 text-stone-700 font-medium text-xs hover:bg-stone-200 transition-colors flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={isSubmitting || selected.length === 0}
          className="flex-1 py-3 px-6 rounded-2xl bg-stone-900 text-white font-medium text-sm hover:bg-stone-800 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
        >
          <span>{isSubmitting ? 'Saving your profile...' : 'Save Profile & Continue'}</span>
          <ArrowRight className="w-4 h-4 text-amber-300" />
        </button>
      </div>
    </div>
  );
};
