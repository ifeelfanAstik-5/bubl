import { z } from 'zod';
import { ALL_HOBBIES, BUBBLE_TYPES } from '../../shared/constants';
import { findFlaggedKeywords } from '../../shared/moderation';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{3,8}$/, 'Invalid color');

/** Mirrors AvatarConfig in shared/types.ts so arbitrary JSON is never stored as an avatar. */
export const AvatarSchema = z.object({
  skinColor: hexColor,
  hairStyle: z.enum(['classic', 'wavy', 'curly', 'bun', 'bob', 'short', 'buzz', 'ponytail']),
  hairColor: hexColor,
  eyeStyle: z.enum(['calm', 'gentle', 'smiling', 'curious', 'winking']),
  mouthStyle: z.enum(['subtle_smile', 'warm_grin', 'calm', 'thoughtful']),
  glassesStyle: z.enum(['none', 'round', 'wire', 'square']),
  clothingStyle: z.enum(['sweater', 'hoodie', 'turtleneck', 'buttondown', 'cardigan']),
  clothingColor: hexColor,
  bgTint: hexColor
});

export const HobbySchema = z.string().refine((h) => ALL_HOBBIES.includes(h), 'Unknown hobby');

export const LanguagesSchema = z.array(z.string().trim().min(1).max(30)).min(1).max(8);

const BUBBLE_TYPE_IDS = BUBBLE_TYPES.map((t) => t.id) as [string, ...string[]];
export const BubbleTypeSchema = z.enum(BUBBLE_TYPE_IDS);

export const STARTER_BUBBLE_TYPES: string[] = BUBBLE_TYPES.filter((t) => t.isStarterChoice).map((t) => t.id);

export const BubbleColorSchema = hexColor;

/** Pen names double as login names: no "@" so they never look like an email. */
export const NicknameSchema = z
  .string()
  .trim()
  .min(2, 'Name must be at least 2 characters')
  .max(30, 'Name must be at most 30 characters')
  .refine((n) => !n.includes('@'), 'Name cannot contain "@"');

/** Age in whole years from a YYYY-MM-DD date of birth, or null if the date is invalid or in the future. */
export function ageFromDob(dob: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const m = now.getUTCMonth() - birth.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < birth.getUTCDate())) age--;
  return age >= 1 && age <= 120 ? age : null;
}

export const DobSchema = z.string().refine((d) => ageFromDob(d) !== null, 'Please enter a valid date of birth');

export const CoordinatesSchema = {
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180)
};

export const StarterTypesSchema = z
  .array(z.string().refine((t) => STARTER_BUBBLE_TYPES.includes(t), 'Only starter bubble types can be chosen'))
  .min(1)
  .max(2);

/** Profile text other people read follows the same anti-dating rules as bubbles. */
export function profileTextProblem(fields: Record<string, string | undefined>): string | null {
  for (const [label, value] of Object.entries(fields)) {
    if (!value) continue;
    const flagged = findFlaggedKeywords(value);
    if (flagged.length > 0) {
      return `Your ${label} contains words Bubl keeps out of profiles (${flagged.map((w) => `"${w}"`).join(', ')}). Bubl is for platonic, thoughtful pen pals. Please rephrase.`;
    }
  }
  return null;
}
