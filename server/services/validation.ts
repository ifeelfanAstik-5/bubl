import { z } from 'zod';
import { ALL_HOBBIES, BUBBLE_TYPES } from '../../shared/constants';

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
