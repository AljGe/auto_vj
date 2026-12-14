/** Bloom gradient picker: presets and one custom gradient, several taken in turn phrase by phrase. */

import { memo } from 'react';
import { BLOOM_PALETTES, PALETTE_CUSTOM } from '@autovj/core';
import type { Palette } from '@autovj/core';
import type { ControlEngine } from './engine';
import { Group } from './widgets';

function hex(c: readonly number[]): string {
  return `#${c
    .slice(0, 3)
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

function fromHex(value: string): Palette | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  return m
    ? [
        parseInt(m[1], 16) / 255,
        parseInt(m[2], 16) / 255,
        parseInt(m[3], 16) / 255,
      ]
    : null;
}

function strip(stops: readonly (readonly number[])[]): string {
  return `linear-gradient(90deg, ${stops.map(hex).join(', ')})`;
}

export const BloomPalettes = memo(function BloomPalettes({
  engine,
  picks,
  custom,
}: {
  engine: ControlEngine;
  picks: readonly string[];
  custom: readonly Palette[];
}) {
  const toggle = (id: string) => {
    const on = picks.includes(id);
    // One gradient always stays selected.
    if (on && picks.length === 1) return;
    engine.applySettings({
      bloomPalettes: on ? picks.filter((p) => p !== id) : [...picks, id],
    });
  };
  const options = [
    ...BLOOM_PALETTES,
    { id: PALETTE_CUSTOM, name: 'Custom', stops: custom },
  ];
  return (
    <>
      <Group label='Bloom colours'>
        <span className='buttons bloom-palettes' data-testid='bloom-palettes'>
          {options.map((option) => {
            const on = picks.includes(option.id);
            return (
              <button
                key={option.id}
                type='button'
                data-palette={option.id}
                aria-pressed={on}
                className={on ? 'chip active' : 'chip'}
                title={
                  picks.length > 1 && on
                    ? 'Taken in turn with the other selected gradients, one per phrase'
                    : `Use ${option.name} while Bloom is on`
                }
                onClick={() => toggle(option.id)}
              >
                <span
                  className='palette-strip'
                  style={{ background: strip(option.stops) }}
                  aria-hidden='true'
                />
                {option.name}
              </button>
            );
          })}
        </span>
      </Group>
      {picks.includes(PALETTE_CUSTOM) ? (
        <Group label='Custom'>
          <span className='buttons bloom-custom'>
            {custom.map((stop, i) => (
              <input
                key={i}
                type='color'
                aria-label={`Custom Bloom colour ${i + 1} of 4, dark to light`}
                value={hex(stop)}
                onChange={(e) => {
                  const c = fromHex(e.target.value);
                  if (!c) return;
                  engine.applySettings({
                    bloomCustom: custom.map((s, j) =>
                      j === i ? c : ([s[0], s[1], s[2]] as Palette),
                    ),
                  });
                }}
              />
            ))}
          </span>
        </Group>
      ) : null}
    </>
  );
});
