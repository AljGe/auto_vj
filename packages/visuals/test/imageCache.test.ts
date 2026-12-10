import { describe, expect, it } from 'vitest';
import { pickVictim } from '../src/renderer/imageCache';

describe('image cache victim', () => {
  const img = (url: string, lastUsed: number, wanted: boolean) => ({ url, lastUsed, wanted });

  it('drops images outside the preloaded set before any of the set, oldest first', () => {
    const list = [img('set-old', 1, true), img('other-new', 50, false), img('other-old', 10, false)];
    expect(pickVictim(list, false)).toBe('other-old');
  });

  it('falls back to the least recently used image of the set', () => {
    expect(pickVictim([img('a', 30, true), img('b', 20, true)], false)).toBe('b');
  });

  it('a preload never evicts an image of its own set', () => {
    expect(pickVictim([img('a', 30, true), img('b', 20, true)], true)).toBeNull();
    expect(pickVictim([img('a', 30, true), img('c', 40, false)], true)).toBe('c');
  });

  it('nothing to drop', () => {
    expect(pickVictim([], false)).toBeNull();
  });
});
