import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHAPTERS,
  EMPTY_STORY,
  getChapter,
  getStory,
  isUnlocked,
  nextChapter,
  pick,
  saveStory,
  withCompleted,
  type Bilingual,
} from '../src/story/chapters';

const BENGALI = /[ঀ-৿]/;

function allStrings(): Bilingual[] {
  return CHAPTERS.flatMap((c) => [
    c.title,
    c.blurb,
    ...c.intro,
    c.win,
    ...(c.winRingLost ? [c.winRingLost] : []),
    c.fail.time,
    c.fail.wrecked,
    c.fail.pedestrian,
  ]);
}

describe('chapter data', () => {
  it('has unique ids', () => {
    expect(new Set(CHAPTERS.map((c) => c.id)).size).toBe(CHAPTERS.length);
  });

  it('gives every string an English and a Bangla version', () => {
    for (const text of allStrings()) {
      expect(text.en.trim().length).toBeGreaterThan(0);
      expect(BENGALI.test(text.bn)).toBe(true);
    }
  });

  it('keeps intro cards short enough to read during the countdown', () => {
    for (const chapter of CHAPTERS) {
      expect(chapter.intro.length).toBeGreaterThan(0);
      expect(chapter.intro.length).toBeLessThanOrEqual(3);
    }
  });

  it('only gives a ring-lost win line to chapters that have a ring', () => {
    for (const chapter of CHAPTERS) {
      expect(chapter.winRingLost !== undefined).toBe(chapter.ring);
    }
  });

  it('looks chapters up and picks a language', () => {
    expect(getChapter('biye').id).toBe('biye');
    expect(() => getChapter('nope' as never)).toThrow();
    expect(pick({ en: 'a', bn: 'খ' }, 'bn')).toBe('খ');
    expect(pick({ en: 'a', bn: 'খ' }, 'en')).toBe('a');
  });

  it('knows the chapter after each one', () => {
    expect(nextChapter('interview')?.id).toBe('biye');
    expect(nextChapter('biye')).toBeNull();
  });
});

describe('unlocking', () => {
  it('opens the first chapter from the start and the second after the first is finished', () => {
    expect(isUnlocked('interview', EMPTY_STORY)).toBe(true);
    expect(isUnlocked('biye', EMPTY_STORY)).toBe(false);
    expect(isUnlocked('biye', { completed: ['interview'] })).toBe(true);
  });

  it('records a completion once and does not mutate the old state', () => {
    const once = withCompleted(EMPTY_STORY, 'interview');
    expect(once.completed).toEqual(['interview']);
    expect(withCompleted(once, 'interview')).toBe(once);
    expect(EMPTY_STORY.completed).toEqual([]);
  });
});

describe('getStory / saveStory', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage(initial: Record<string, string> = {}) {
    const store = { ...initial };
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    });
    return store;
  }

  it('round-trips under the mm. prefix', () => {
    const store = stubStorage();
    saveStory({ completed: ['interview'] });
    expect(Object.keys(store)).toEqual(['mm.story']);
    expect(getStory()).toEqual({ completed: ['interview'] });
  });

  it('falls back to empty on missing, corrupt or unknown data', () => {
    stubStorage();
    expect(getStory()).toEqual(EMPTY_STORY);
    stubStorage({ 'mm.story': '{"completed":["nope"]}' });
    expect(getStory()).toEqual(EMPTY_STORY);
    stubStorage({ 'mm.story': 'not json' });
    expect(getStory()).toEqual(EMPTY_STORY);
  });

  it('does not throw when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => saveStory(EMPTY_STORY)).not.toThrow();
    expect(getStory()).toEqual(EMPTY_STORY);
  });
});
