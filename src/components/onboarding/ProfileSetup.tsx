import React, { useState } from 'react';
import { UserProfile, AvatarConfig, BubbleType } from '../../types';
import { apiClient } from '../../services/apiClient';
import { StepManifesto } from './steps/StepManifesto';
import { StepSoulIdentity } from './steps/StepSoulIdentity';
import { StepAvatarStudio } from './steps/StepAvatarStudio';
import { StepHobbiesPicker } from './steps/StepHobbiesPicker';
import { StepStarterTypes } from './steps/StepStarterTypes';
import { StepFirstBubbleRitual } from './steps/StepFirstBubbleRitual';
import { LogOut } from 'lucide-react';

interface ProfileSetupProps {
  /** The freshly signed-up account; its generated name and default avatar are only a starting point. */
  user: UserProfile;
  onComplete: (user: UserProfile) => void;
  onLogout: () => void;
}

type Step = 1 | 2 | 3 | 4 | 5 | 6;
const TOTAL_STEPS = 6;

/**
 * Every new account chooses its own identity before entering the airspace:
 * manifesto → name, birth date, city, about → avatar → hobbies → bubble types → optional first bubble.
 */
export const ProfileSetup: React.FC<ProfileSetupProps> = ({ user, onComplete, onLogout }) => {
  const [step, setStep] = useState<Step>(1);

  const [nickname, setNickname] = useState(user.nickname || '');
  const [dob, setDob] = useState('');
  const [pronouns, setPronouns] = useState('they/them');
  const [location, setLocation] = useState('');
  const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [bio, setBio] = useState('');
  const [languages, setLanguages] = useState<string[]>(['English']);
  const [exchangeInterest, setExchangeInterest] = useState('');
  const [avatar, setAvatar] = useState<AvatarConfig>(user.avatar);
  const [hobbies, setHobbies] = useState<string[]>([]);
  const [starterTypes, setStarterTypes] = useState<BubbleType[]>(['thought']);

  // Saved profile (after step 5) and the optional first bubble
  const [savedUser, setSavedUser] = useState<UserProfile | null>(null);
  const [firstBubbleTitle, setFirstBubbleTitle] = useState('');
  const [firstBubbleContent, setFirstBubbleContent] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveProfile = async () => {
    if (!coords) {
      setError('Please pick your home city from the search results.');
      setStep(2);
      return;
    }
    setIsSubmitting(true);
    setError(null);
    const res = await apiClient.setupProfile({
      nickname: nickname.trim(),
      dob,
      pronouns,
      location,
      latitude: coords.latitude,
      longitude: coords.longitude,
      bio: bio.trim(),
      languages,
      exchangeInterest: exchangeInterest.trim(),
      hobbies,
      avatar,
      unlockedBubbleTypes: starterTypes
    });
    setIsSubmitting(false);

    if (res.success && res.data) {
      setSavedUser(res.data);
      setStep(6);
    } else {
      setError(res.error || 'Your profile could not be saved. Please try again.');
      // Name, birth date, city and about live on the identity step
      if (/name|birth|city|about|exchange/i.test(res.error || '')) setStep(2);
    }
  };

  const publishFirstBubble = async () => {
    if (!savedUser) return;
    setIsSubmitting(true);
    setError(null);
    const res = await apiClient.publishBubble({
      title: firstBubbleTitle.trim(),
      content: firstBubbleContent.trim(),
      bubbleType: starterTypes[0],
      bubbleColor: '#F3EFEA',
      breathEffort: 'balanced',
      hobbies: hobbies.slice(0, 4)
    });
    setIsSubmitting(false);

    if (!res.success) {
      setError(res.error || 'Your bubble could not be released. You can skip and try later.');
      return;
    }
    // The server decides the outcome; refresh the profile so vial, XP and any warning are accurate
    const fresh = await apiClient.getMe();
    onComplete(fresh || savedUser);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-stone-900/60 backdrop-blur-md animate-fade-in overflow-y-auto">
      <div className="relative w-full max-w-xl my-8 bg-[#FAF8F5] rounded-3xl border border-white/80 shadow-[0_20px_60px_-15px_rgba(40,30,20,0.3)] overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-stone-200/60">
          <div className="flex items-center gap-2">
            <span className="text-sm">🫧</span>
            <span className="font-serif font-semibold text-xs text-stone-700 tracking-wide uppercase">
              Step {step} of {TOTAL_STEPS}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1).map((s) => (
              <div
                key={s}
                className={`h-1.5 rounded-full transition-all ${
                  s === step ? 'w-6 bg-amber-600' : s < step ? 'w-2 bg-stone-400' : 'w-2 bg-stone-200'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="p-1 rounded-full text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 md:p-8">
          {step === 1 && <StepManifesto onAgree={() => setStep(2)} />}

          {step === 2 && (
            <>
              {error && (
                <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>
              )}
              <StepSoulIdentity
                nickname={nickname}
                onNicknameChange={setNickname}
                dob={dob}
                onDobChange={(newDob) => setDob(newDob)}
                pronouns={pronouns}
                onPronounsChange={setPronouns}
                location={location}
                hasCoordinates={coords !== null}
                onLocationChange={(loc, latitude, longitude) => {
                  setLocation(loc);
                  setCoords({ latitude, longitude });
                }}
                bio={bio}
                onBioChange={setBio}
                languages={languages}
                onLanguagesChange={setLanguages}
                exchangeInterest={exchangeInterest}
                onExchangeInterestChange={setExchangeInterest}
                onNext={() => {
                  setError(null);
                  setStep(3);
                }}
              />
            </>
          )}

          {step === 3 && (
            <StepAvatarStudio avatar={avatar} onChange={setAvatar} onNext={() => setStep(4)} onBack={() => setStep(2)} />
          )}

          {step === 4 && (
            <StepHobbiesPicker
              selectedHobbies={hobbies}
              onChange={setHobbies}
              onNext={() => setStep(5)}
              onBack={() => setStep(3)}
            />
          )}

          {step === 5 && (
            <StepStarterTypes
              selected={starterTypes}
              onChange={setStarterTypes}
              onNext={saveProfile}
              onBack={() => setStep(4)}
              isSubmitting={isSubmitting}
              error={error}
            />
          )}

          {step === 6 && savedUser && (
            <StepFirstBubbleRitual
              firstBubbleTitle={firstBubbleTitle}
              onTitleChange={setFirstBubbleTitle}
              firstBubbleContent={firstBubbleContent}
              onContentChange={setFirstBubbleContent}
              bubbleType={starterTypes[0]}
              onBubbleTypeChange={() => {}}
              onSubmit={publishFirstBubble}
              onBack={() => setStep(5)}
              onSkip={() => onComplete(savedUser)}
              isSubmitting={isSubmitting}
              error={error}
            />
          )}
        </div>
      </div>
    </div>
  );
};
