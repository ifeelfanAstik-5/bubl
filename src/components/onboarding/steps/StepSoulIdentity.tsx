import React, { useState } from 'react';
import { User, Calendar, Sparkles, MessageSquare, Globe, ArrowRight, AlertCircle } from 'lucide-react';
import { CitySearch } from '../CitySearch';

interface StepSoulIdentityProps {
  nickname: string;
  onNicknameChange: (val: string) => void;
  dob: string;
  onDobChange: (dob: string, age: number) => void;
  pronouns: string;
  onPronounsChange: (val: string) => void;
  location: string;
  hasCoordinates: boolean;
  onLocationChange: (loc: string, lat: number, lon: number) => void;
  bio: string;
  onBioChange: (val: string) => void;
  languages: string[];
  onLanguagesChange: (langs: string[]) => void;
  exchangeInterest: string;
  onExchangeInterestChange: (val: string) => void;
  onNext: () => void;
}

const POPULAR_LANGUAGES = [
  'English', 'Spanish', 'French', 'Japanese', 'Hindi', 'German',
  'Italian', 'Mandarin', 'Portuguese', 'Korean', 'Arabic', 'Russian'
];

export const StepSoulIdentity: React.FC<StepSoulIdentityProps> = ({
  nickname,
  onNicknameChange,
  dob,
  onDobChange,
  pronouns,
  onPronounsChange,
  location,
  hasCoordinates,
  onLocationChange,
  bio,
  onBioChange,
  languages,
  onLanguagesChange,
  exchangeInterest,
  onExchangeInterestChange,
  onNext
}) => {
  const [error, setError] = useState<string | null>(null);

  const handleDobInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (!val) {
      onDobChange('', 0);
      return;
    }
    const birthDate = new Date(val);
    const today = new Date();
    let computedAge = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      computedAge--;
    }
    onDobChange(val, Math.max(0, computedAge));
  };

  const toggleLanguage = (lang: string) => {
    if (languages.includes(lang)) {
      if (languages.length > 1) {
        onLanguagesChange(languages.filter((l) => l !== lang));
      }
    } else {
      onLanguagesChange([...languages, lang]);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!nickname.trim()) {
      setError('Please provide a name or pen name.');
      return;
    }

    if (!dob) {
      setError('Please provide your date of birth.');
      return;
    }

    if (!location.trim() || !hasCoordinates) {
      setError('Please search for your home city and pick it from the list, so letters travel the real distance.');
      return;
    }

    if (!bio.trim()) {
      setError('Please write a brief about section describing your quiet contemplations.');
      return;
    }

    onNext();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5 animate-fade-in text-stone-800">
      <div className="text-center space-y-1">
        <h2 className="text-xl font-serif font-bold text-stone-900 tracking-tight">
          Soul Identity & Origins
        </h2>
        <p className="text-xs text-stone-500 max-w-sm mx-auto">
          Start from a pure blank canvas. No prefilled identities — this is your authentic presence.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Row 1: Pen Name & Pronouns */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 space-y-1.5">
          <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider block">
            Name / Pen Name <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <User className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={nickname}
              onChange={(e) => onNicknameChange(e.target.value)}
              placeholder="e.g. Sylvan, Rowan, Maya"
              maxLength={30}
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 transition-all placeholder:text-stone-400"
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider block">
            Pronouns
          </label>
          <select
            value={pronouns}
            onChange={(e) => onPronounsChange(e.target.value)}
            className="w-full px-3 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 transition-all"
          >
            <option value="they/them">they/them</option>
            <option value="she/her">she/her</option>
            <option value="he/him">he/him</option>
            <option value="she/they">she/they</option>
            <option value="he/they">he/they</option>
            <option value="prefer not to say">prefer not to say</option>
          </select>
        </div>
      </div>

      {/* Row 2: Date of Birth & City */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider block">
            Date of Birth <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <Calendar className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={dob}
              onChange={handleDobInput}
              max={new Date().toISOString().split('T')[0]}
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 transition-all"
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider block">
            Home City / Winds Origin <span className="text-rose-500">*</span>
          </label>
          <CitySearch value={location} hasCoordinates={hasCoordinates} onSelect={onLocationChange} />
        </div>
      </div>

      {/* Row 3: Languages Spoken */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider flex items-center gap-1.5">
          <Globe className="w-3.5 h-3.5 text-stone-500" />
          <span>Languages for Letter Exchange</span>
        </label>
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {POPULAR_LANGUAGES.map((lang) => {
            const isSelected = languages.includes(lang);
            return (
              <button
                key={lang}
                type="button"
                onClick={() => toggleLanguage(lang)}
                className={`px-3 py-1 rounded-full text-xs transition-all border ${
                  isSelected
                    ? 'bg-amber-100/80 border-amber-300 text-amber-900 font-medium'
                    : 'bg-stone-50 border-stone-200 text-stone-600 hover:border-stone-300'
                }`}
              >
                {lang} {isSelected ? '✓' : '+'}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 4: Soul Bio / About Section */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-stone-500" />
            <span>About You (Soul Bio) <span className="text-rose-500">*</span></span>
          </span>
          <span className="text-[11px] text-stone-400 font-normal">{bio.length}/500</span>
        </label>
        <textarea
          rows={3}
          maxLength={500}
          value={bio}
          onChange={(e) => onBioChange(e.target.value)}
          placeholder="Share a quiet glimpse into what centers you: your ritual morning tea, analog hobbies, books that altered your thinking, or why you seek unhurried letters..."
          className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 transition-all placeholder:text-stone-400 leading-relaxed resize-none"
          required
        />
      </div>

      {/* Row 5: Topics / Exchange Interest */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-stone-700 uppercase tracking-wider flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-stone-500" />
          <span>Contemplations & Exchange Interests</span>
        </label>
        <input
          type="text"
          value={exchangeInterest}
          onChange={(e) => onExchangeInterestChange(e.target.value)}
          placeholder="e.g. Film Photography & Literature, Handcraft & Analog Audio, Stargazing"
          className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-stone-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 transition-all placeholder:text-stone-400"
        />
      </div>

      <div className="pt-2">
        <button
          type="submit"
          className="w-full py-3.5 px-6 rounded-2xl bg-stone-900 text-white font-medium text-sm tracking-wide hover:bg-stone-800 transition-all shadow-md hover:shadow-lg flex items-center justify-center gap-2"
        >
          <span>Continue to Avatar Studio</span>
          <ArrowRight className="w-4 h-4 text-amber-300" />
        </button>
      </div>
    </form>
  );
};
