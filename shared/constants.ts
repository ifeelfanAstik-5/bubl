import { BubbleType, BubbleTypeDefinition } from './types';

export const MAX_ORBITS = 50;
export const DAILY_BURSTS_LIMIT = 3;
export const DAILY_ATMOSPHERE_BUBBLES = 5;
export const TITLE_MAX_WORDS = 10;
export const WEEKLY_PUBLISH_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const SUSPENSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_WARNINGS_BEFORE_SUSPENSION = 3;

// Soap Mixture Vial economy: rewards are scarce so they keep their meaning
export const VIAL_MAX_ML = 100;
export const BUBBLE_COST_ML = 25;
export const DAILY_DEW_ML = 30;
export const BREATH_PAUSE_ML = 15;
export const BREATH_PAUSE_XP = 10;
export const BREATH_PAUSE_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const LETTER_REPLY_ML = 10;
export const LETTER_REPLY_XP = { gentle: 15, balanced: 10, deep: 20 } as const;

/**
 * Breath effort choices as the server applies them: deep air carries a letter fastest
 * (0.8x drift time), gentle slowest (1.2x), see calculateWindPacedTransitMs. The XP is
 * earned only when the letter is a reply to one that has arrived.
 */
/**
 * Bubl tuning: every number here is a placeholder until it is decided.
 * Open decisions are listed in docs/TODO-bubl-types.md.
 */
export const BUBL_TUNING = {
  /** Soap fluid a breath costs. A gentle breath is free; deeper breaths travel faster and spend fluid. */
  breathCostMl: { gentle: 0, balanced: 5, deep: 15 },
  /** Breath XP needed to reach each level. */
  levelXp: { 2: 150, 3: 400 },
  /** Distinct days with bubls between one pair of pen pals (either side) that unlock the lantern. */
  lanternBublDays: 7,
  /** Spirit bubls a person may send in any 7-day window. */
  spiritPerWeek: 1,
  /** Shortest answer accepted when replying to an echo question. */
  echoMinAnswerChars: 20,
  /** Sky moods: how long they last and how many particles they may draw. */
  moodDurationMs: { echo: 3_000, lantern: 8_000, haiku: 12_000, spirit: 25_000 },
  moodMaxParticles: 12
} as const;

export type BreathEffort = 'gentle' | 'balanced' | 'deep';

export const BREATH_EFFORTS = [
  { id: 'deep', label: 'Deep Exhale', pace: 'Fastest drift', costMl: BUBL_TUNING.breathCostMl.deep },
  { id: 'balanced', label: 'Balanced Puff', pace: 'Steady drift', costMl: BUBL_TUNING.breathCostMl.balanced },
  { id: 'gentle', label: 'Gentle Breeze', pace: 'Slowest drift', costMl: BUBL_TUNING.breathCostMl.gentle }
] as const;
export const BURST_XP = 10;
export const PUBLISH_XP = 25;

/** Breath level thresholds shared by client and server. */
export const breathLevelFor = (exp: number) =>
  exp >= BUBL_TUNING.levelXp[3] ? 3 : exp >= BUBL_TUNING.levelXp[2] ? 2 : 1;

/** XP the progress bar fills towards: the next level, or Level 3's threshold once there. */
export const nextLevelXp = (level: number) =>
  level <= 1 ? BUBL_TUNING.levelXp[2] : BUBL_TUNING.levelXp[3];

/**
 * How each bubble type is earned (placeholders, see docs/TODO-bubl-types.md).
 * - starter: chosen at signup
 * - level: reached that Breath Level
 * - bublDays: bubls exchanged with one pen pal on that many different days
 * - everyone: available to all; spirit is limited by BUBL_TUNING.spiritPerWeek instead
 */
export type UnlockRule =
  | { kind: 'starter' }
  | { kind: 'level'; level: 2 | 3 }
  | { kind: 'bublDays'; days: number }
  | { kind: 'everyone' };

export const UNLOCK_RULES: Record<BubbleType, UnlockRule> = {
  thought: { kind: 'starter' },
  echo: { kind: 'starter' },
  resonance: { kind: 'level', level: 2 },
  lantern: { kind: 'bublDays', days: BUBL_TUNING.lanternBublDays },
  ember: { kind: 'level', level: 3 },
  haiku: { kind: 'level', level: 2 },
  spirit: { kind: 'everyone' }
};

export function unlockRequirementText(rule: UnlockRule): string {
  switch (rule.kind) {
    case 'starter':
      return 'Available at start';
    case 'level':
      return `Reach Breath Level ${rule.level}`;
    case 'bublDays':
      return `Share bubls with one pen pal on ${rule.days} different days`;
    case 'everyone':
      return `Open to everyone, ${BUBL_TUNING.spiritPerWeek} a week`;
  }
}

export const ALL_HOBBIES = [
  'Literature',
  'Cinema',
  'Coffee Brewing',
  'Stargazing',
  'Indie Music',
  'Vinyl Records',
  'Architecture',
  'Film Photography',
  'Ceramics',
  'Philosophy',
  'Botanical Gardening',
  'Poetry',
  'Baking',
  'Hiking & Mountains',
  'Watercolor Painting',
  'Board Games',
  'Language Learning',
  'Old Bookstores',
  'Folk Lore',
  'Tea Ceremonies',
  'Cycling',
  'Psychology'
];

export interface HobbyCategory {
  id: string;
  name: string;
  icon: string;
  hobbies: string[];
}

export const HOBBY_CATEGORIES: HobbyCategory[] = [
  {
    id: 'letters',
    name: 'Letters & Thought',
    icon: '📖',
    hobbies: ['Literature', 'Philosophy', 'Old Bookstores', 'Poetry', 'Psychology']
  },
  {
    id: 'living',
    name: 'Sensory & Slow Living',
    icon: '☕',
    hobbies: ['Coffee Brewing', 'Tea Ceremonies', 'Baking', 'Ceramics', 'Folk Lore']
  },
  {
    id: 'nature',
    name: 'Nature & Skies',
    icon: '✨',
    hobbies: ['Stargazing', 'Botanical Gardening', 'Hiking & Mountains', 'Cycling']
  },
  {
    id: 'arts',
    name: 'Analog & Visual Arts',
    icon: '🎞️',
    hobbies: ['Film Photography', 'Vinyl Records', 'Architecture', 'Watercolor Painting', 'Cinema']
  },
  {
    id: 'mind',
    name: 'Wonders & Learning',
    icon: '🧩',
    hobbies: ['Board Games', 'Language Learning', 'Indie Music']
  }
];

export const HOBBY_ICONS: Record<string, string> = {
  'Literature': '📖',
  'Cinema': '🎬',
  'Coffee Brewing': '☕',
  'Stargazing': '🌌',
  'Indie Music': '🎵',
  'Vinyl Records': '📻',
  'Architecture': '🏛️',
  'Film Photography': '📷',
  'Ceramics': '🏺',
  'Philosophy': '💭',
  'Botanical Gardening': '🌿',
  'Poetry': '🪶',
  'Baking': '🥐',
  'Hiking & Mountains': '⛰️',
  'Watercolor Painting': '🎨',
  'Board Games': '🎲',
  'Language Learning': '🗣️',
  'Old Bookstores': '📚',
  'Folk Lore': '📜',
  'Tea Ceremonies': '🍵',
  'Cycling': '🚲',
  'Psychology': '🧠'
};

/** Bubble types. How each is earned lives in UNLOCK_RULES; open choices in docs/TODO-bubl-types.md. */
export const BUBBLE_TYPES: BubbleTypeDefinition[] = [
  {
    id: 'thought',
    name: 'Thought Bubble',
    tagline: 'Deep written reflection',
    description: 'Long-form personal perspectives, book insights, crafts, and life philosophies.',
    icon: 'file-text',
    color: '#8D7B68',
    isStarterChoice: true,
    unlockRequirement: 'Available at start'
  },
  {
    id: 'echo',
    name: 'Echo Bubble',
    tagline: 'A poignant question to answer',
    description: 'Carries a single thoughtful question. Readers must answer the question to exchange thoughts.',
    icon: 'help-circle',
    color: '#4D7C9E',
    isStarterChoice: true,
    unlockRequirement: 'Available at start'
  },
  {
    id: 'resonance',
    name: 'Resonance Bubble',
    tagline: 'Tuned to shared passions',
    description: 'Encapsulated with a harmonic frequency. Can only be burst if you share matching hobbies.',
    icon: 'sparkles',
    color: '#D97757',
    isStarterChoice: false,
    unlockRequirement: unlockRequirementText(UNLOCK_RULES.resonance)
  },
  {
    id: 'lantern',
    name: 'Lantern Bubble',
    tagline: 'Midnight & dusk thoughts',
    description: 'Glows with quiet warmth for night owls, stargazers, and late-night thinkers.',
    icon: 'lamp',
    color: '#C4973B',
    isStarterChoice: false,
    unlockRequirement: unlockRequirementText(UNLOCK_RULES.lantern)
  },
  {
    id: 'ember',
    name: 'Slow Ember Bubble',
    tagline: 'A gentle patience capsule',
    description: 'A slow-burning bubble that asks for a moment of quiet meditation before unveiling its words.',
    icon: 'flame',
    color: '#B05D3B',
    isStarterChoice: false,
    unlockRequirement: unlockRequirementText(UNLOCK_RULES.ember)
  },
  {
    id: 'haiku',
    name: 'Haiku & Verse Bubble',
    tagline: 'Rhythmic poetic verses',
    description: 'Minimalist 3-to-5 line poetry capturing a fleeting observation, weather, or season.',
    icon: 'feather',
    color: '#5E8B67',
    isStarterChoice: false,
    unlockRequirement: unlockRequirementText(UNLOCK_RULES.haiku)
  },
  {
    id: 'spirit',
    name: 'Spirit Bubl',
    tagline: 'A rare evening glow',
    description: 'A very rare bubl for one pen pal. When it opens, their sky dims to evening and fireflies drift for a moment.',
    icon: 'sparkle',
    color: '#5B5F97',
    isStarterChoice: false,
    unlockRequirement: unlockRequirementText(UNLOCK_RULES.spirit),
    messageOnly: true
  }
];

export const BUBBLE_PALETTES = [
  { id: 'rose', name: 'Morning Mist Rose', tint: '#FDF0EC', border: '#F2C8BD', badge: '#D97757' },
  { id: 'sage', name: 'Quiet Sage Leaf', tint: '#EDF4EE', border: '#C0DBC4', badge: '#5E8B67' },
  { id: 'amber', name: 'Warm Amber Sun', tint: '#FCF7EB', border: '#EBD7A7', badge: '#C4973B' },
  { id: 'sky', name: 'Open Ocean Dusk', tint: '#EDF3F7', border: '#BDD4E3', badge: '#4D7C9E' },
  { id: 'lavender', name: 'Dusk Violet', tint: '#F5F0F7', border: '#D9C8DF', badge: '#825B96' }
];

