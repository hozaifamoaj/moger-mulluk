// Story chapters: the same Mohakhali -> Banani route and the same rules, with a
// reason to be late. Chapters change nothing in the sim, the scoring or the
// leaderboard: they are story cards, outcome lines and one cosmetic status.
// Presentation/I-O layer.
import type { FailReason } from '../sim/types';
import type { Language } from '../settings';
import * as storage from '../storage';

export type ChapterId = 'interview' | 'biye';

/** A string in both supported languages. */
export interface Bilingual {
  en: string;
  bn: string;
}

export interface Chapter {
  id: ChapterId;
  title: Bilingual;
  /** Shown as the card on the chapter list. */
  blurb: Bilingual;
  /** Shown on the card during the countdown. */
  intro: readonly Bilingual[];
  win: Bilingual;
  /** Win line used instead of `win` when the chapter's ring was lost. */
  winRingLost?: Bilingual;
  fail: Record<FailReason, Bilingual>;
  /** Chapter shows the ring status on the HUD (breaks on a real collision). */
  ring: boolean;
}

// The bn strings are first drafts and need a native-speaker review.
export const CHAPTERS: readonly Chapter[] = [
  {
    id: 'interview',
    title: { en: 'The Interview', bn: 'ইন্টারভিউ' },
    blurb: {
      en: 'Rafi has three minutes to make the biggest interview of his life.',
      bn: 'জীবনের সবচেয়ে বড় ইন্টারভিউতে পৌঁছাতে রাফির হাতে তিন মিনিট।',
    },
    intro: [
      { en: "Rafi's big interview is in Banani at 6:00 pm. It is 5:57.", bn: 'রাফির বড় ইন্টারভিউ বনানীতে সন্ধ্যা ৬টায়। এখন ৫টা ৫৭।' },
      { en: 'Mohakhali is jammed, as always. Three minutes. Go!', bn: 'মহাখালীতে যথারীতি জ্যাম। হাতে তিন মিনিট। চলো!' },
    ],
    win: {
      en: 'You walk in with seconds to spare. The interviewer arrives after you, stuck in the same jam.',
      bn: 'কয়েক সেকেন্ড হাতে নিয়েই ঢুকলে। ইন্টারভিউয়ার এলেন তোমার পরে, একই জ্যামে আটকে ছিলেন।',
    },
    fail: {
      time: { en: 'The clock hits six. Maybe they will reschedule. Try again?', bn: 'ঘড়িতে ছয়টা বাজল। হয়তো ওরা অন্য দিন দেবে। আবার চেষ্টা করবে?' },
      wrecked: { en: 'The car gives up before Banani. The interview will have to wait.', bn: 'বনানীর আগেই গাড়ি থেমে গেল। ইন্টারভিউ অপেক্ষা করবে।' },
      pedestrian: { en: 'Everything stops. No interview is worth that. Drive carefully.', bn: 'সব থেমে গেল। কোনো ইন্টারভিউই এর চেয়ে বড় নয়। সাবধানে চালাও।' },
    },
    ring: false,
  },
  {
    id: 'biye',
    title: { en: 'The Biye', bn: 'বিয়ে' },
    blurb: {
      en: "Your brother's wedding starts soon, and you are carrying the ring.",
      bn: 'ভাইয়ের বিয়ে শুরু হতে চলেছে, আর আংটিটা তোমার কাছে।',
    },
    intro: [
      { en: "Your brother's biye is in Banani, and you are carrying the ring.", bn: 'ভাইয়ের বিয়ে বনানীতে, আর আংটিটা তোমার কাছে।' },
      { en: 'Drive fast, but gently. One hard crash and the ring flies out.', bn: 'জোরে চালাও, কিন্তু আস্তে। একটা জোরালো ধাক্কা লাগলেই আংটি ছিটকে যাবে।' },
    ],
    win: {
      en: 'The ring is safe. Your brother says "Qubool" with a smile.',
      bn: 'আংটি নিরাপদ। ভাই হাসিমুখে "কবুল" বলল।',
    },
    winRingLost: {
      en: 'You arrive, but the ring is under the seat. Everyone laughs, you sweat.',
      bn: 'পৌঁছালে, কিন্তু আংটি সিটের নিচে! সবাই হাসল, তুমি ঘামলে।',
    },
    fail: {
      time: { en: 'The groom is waiting. The guests have started on the biryani.', bn: 'বর অপেক্ষা করছে। অতিথিরা বিরিয়ানি শুরু করে দিয়েছে।' },
      wrecked: { en: 'The car and the ring both need rescuing. Try again.', bn: 'গাড়ি আর আংটি, দুটোই উদ্ধার দরকার। আবার চেষ্টা করো।' },
      pedestrian: { en: 'Everything stops. No wedding is worth that. Drive carefully.', bn: 'সব থেমে গেল। কোনো বিয়েই এর চেয়ে বড় নয়। সাবধানে চালাও।' },
    },
    ring: true,
  },
];

export function pick(text: Bilingual, language: Language): string {
  return text[language];
}

export function getChapter(id: ChapterId): Chapter {
  const chapter = CHAPTERS.find((c) => c.id === id);
  if (!chapter) throw new Error(`Unknown chapter: ${id}`);
  return chapter;
}

/** The chapter after `id`, or null for the last one. */
export function nextChapter(id: ChapterId): Chapter | null {
  const index = CHAPTERS.findIndex((c) => c.id === id);
  return CHAPTERS[index + 1] ?? null;
}

// ---- Progress: which chapters the player has finished ----

export interface StoryState {
  completed: ChapterId[];
}

const STORY_KEY = 'story';
export const EMPTY_STORY: StoryState = { completed: [] };

/** The first chapter is always open; each later one opens when the one before it is finished. */
export function isUnlocked(id: ChapterId, state: StoryState): boolean {
  const index = CHAPTERS.findIndex((c) => c.id === id);
  if (index <= 0) return index === 0;
  return state.completed.includes(CHAPTERS[index - 1].id);
}

export function withCompleted(state: StoryState, id: ChapterId): StoryState {
  return state.completed.includes(id) ? state : { completed: [...state.completed, id] };
}

function isValid(value: unknown): value is StoryState {
  if (typeof value !== 'object' || value === null) return false;
  const { completed } = value as { completed?: unknown };
  return Array.isArray(completed) && completed.every((id) => CHAPTERS.some((c) => c.id === id));
}

export function getStory(): StoryState {
  const stored = storage.get<unknown>(STORY_KEY, EMPTY_STORY);
  return isValid(stored) ? stored : EMPTY_STORY;
}

export function saveStory(state: StoryState): void {
  storage.set<StoryState>(STORY_KEY, state);
}
