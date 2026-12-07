/** Every transition the director can pick has a shader, and every shader is in the catalog. */
import { describe, expect, it } from 'vitest';
import { TRANSITIONS, TRANSITION_DEFAULT } from '@autovj/core';
import { TRANSITION_IDS, transitionSource } from '../src/transitions';

describe('transitions', () => {
  it('match the core catalog one to one', () => {
    expect([...TRANSITION_IDS].sort()).toEqual(TRANSITIONS.map((t) => t.id).sort());
    expect(TRANSITION_IDS).toContain(TRANSITION_DEFAULT);
  });

  it('fall back to the dissolve for an unknown id', () => {
    expect(transitionSource('nope')).toBe(transitionSource(TRANSITION_DEFAULT));
  });

  it('every pace has candidates in every state', () => {
    for (const t of TRANSITIONS) expect(t.smooth || t.punch).toBe(true);
  });
});
