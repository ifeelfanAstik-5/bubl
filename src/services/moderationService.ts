import { FLAGGED_KEYWORDS } from '../../shared/moderation';

export const TITLE_MAX_WORDS = 10;

export const ALL_FLAGGED_KEYWORDS = FLAGGED_KEYWORDS;

export interface TitleAnalysisResult {
  isValid: boolean;
  wordCount: number;
  maxWords: number;
  exceedsWordLimit: boolean;
  flaggedKeywords: string[];
  cleanSuggestedTitle: string;
  rephraseMessage?: string;
}

export interface ContentAnalysisResult {
  isClean: boolean;
  flaggedKeywords: string[];
  containsLinks: boolean;
  containsMedia: boolean;
  rephraseGuidance?: string;
}

/**
 * Counts words separated by whitespace
 */
export function countWords(text: string): number {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Scans a string for sensitive or cringe dating keywords
 */
export function findFlaggedKeywords(text: string): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const matched = new Set<string>();

  for (const keyword of ALL_FLAGGED_KEYWORDS) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|\\b|\\s)${escaped}(\\b|\\s|$)`, 'i');
    if (regex.test(lower)) {
      matched.add(keyword);
    }
  }

  return Array.from(matched);
}

/**
 * Sanitizes and cleanses title: removes cringe/dating/offensive keywords at all costs
 * and enforces the word limit.
 */
export function cleanseTitle(rawTitle: string): {
  cleanedTitle: string;
  removedWords: string[];
  wasTruncated: boolean;
} {
  if (!rawTitle) return { cleanedTitle: '', removedWords: [], wasTruncated: false };

  let workingTitle = rawTitle;
  const removedWords: string[] = [];

  // Remove offending keywords case-insensitively
  for (const keyword of ALL_FLAGGED_KEYWORDS) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
    if (regex.test(workingTitle)) {
      removedWords.push(keyword);
      workingTitle = workingTitle.replace(regex, ' ');
    }
  }

  // Remove URLs or handles
  workingTitle = workingTitle.replace(/https?:\/\/\S+/gi, '').replace(/www\.\S+/gi, '');

  // Collapse excess whitespace and trim
  let words = workingTitle.trim().split(/\s+/).filter(Boolean);
  let wasTruncated = false;

  // Enforce word limit on title
  if (words.length > TITLE_MAX_WORDS) {
    words = words.slice(0, TITLE_MAX_WORDS);
    wasTruncated = true;
  }

  let cleanedTitle = words.join(' ');
  // If title was emptied completely by filtering, provide an elegant placeholder
  if (!cleanedTitle && rawTitle.trim()) {
    cleanedTitle = 'Quiet thoughts and morning observations';
  }

  return {
    cleanedTitle,
    removedWords,
    wasTruncated
  };
}

/**
 * Analyzes the title strictly for word limit, offensive language, and dating cringe keywords.
 */
export function analyzeTitle(rawTitle: string): TitleAnalysisResult {
  const trimmed = (rawTitle || '').trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const exceedsWordLimit = wordCount > TITLE_MAX_WORDS;
  const flaggedKeywords = findFlaggedKeywords(trimmed);
  const { cleanedTitle } = cleanseTitle(trimmed);

  let isValid = true;
  let rephraseMessage: string | undefined;

  if (wordCount < 1) {
    isValid = false;
    rephraseMessage = 'Title is required.';
  } else if (exceedsWordLimit) {
    isValid = false;
    rephraseMessage = `Title exceeds word limit (${wordCount}/${TITLE_MAX_WORDS} words). Make it concise to allow quick community scanning.`;
  } else if (flaggedKeywords.length > 0) {
    isValid = false;
    rephraseMessage = `Cringe / dating keywords detected in title: "${flaggedKeywords.join(
      ', '
    )}". Titles must be clean and unhurried. Please rephrase or use the Cleanse Title button.`;
  }

  return {
    isValid,
    wordCount,
    maxWords: TITLE_MAX_WORDS,
    exceedsWordLimit,
    flaggedKeywords,
    cleanSuggestedTitle: cleanedTitle,
    rephraseMessage
  };
}

/**
 * Analyzes content before publishing to prompt rephrasing if sensitive words or links are found.
 */
export function analyzeContent(
  content: string,
  promptQuestion?: string
): ContentAnalysisResult {
  const combined = `${content || ''} ${promptQuestion || ''}`.trim();
  const flaggedKeywords = findFlaggedKeywords(combined);

  const linkRegex = /(https?:\/\/|www\.|\.com\b|\.org\b|\.net\b|\.io\b|\.app\b|\.me\b|\.co\b|http:\/\/)/i;
  const containsLinks = linkRegex.test(combined);

  const mediaRegex = /<img|!\[.*\]\(.*\)/i;
  const containsMedia = mediaRegex.test(combined);

  const isClean = flaggedKeywords.length === 0 && !containsLinks && !containsMedia;

  let rephraseGuidance: string | undefined;
  if (flaggedKeywords.length > 0) {
    rephraseGuidance = `We noticed phrasing like "${flaggedKeywords.slice(0, 3).join(', ')}". Bubble is a sanctuary for ideas, crafts, and books—not dating or hookup solicitations. Please rephrase your thought around intellectual or observational themes before releasing.`;
  } else if (containsLinks) {
    rephraseGuidance = 'Public bubbles cannot include links or web URLs. Links can be shared in 1-on-1 conversations after mutual handshake.';
  } else if (containsMedia) {
    rephraseGuidance = 'Public bubbles cannot contain media attachments. Photos and voice memos are shared solely in 1-on-1 private correspondence.';
  }

  return {
    isClean,
    flaggedKeywords,
    containsLinks,
    containsMedia,
    rephraseGuidance
  };
}
