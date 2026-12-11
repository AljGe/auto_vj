/** Lightweight touch/pointer neon doodle studio (outputs compact numeric polyline strokes). */

import { useEffect, useRef, useState } from 'react';
import type { DoodleStroke } from './client';

const SIZE = 320;
const MAX_STROKES = 24;
const MAX_POINTS = 400;
const COLORS = ['#7be0c0', '#ff6ad5', '#ffd166', '#6ec6ff'] as const;
const WIDTHS = [
  { label: 'Thin', value: 4 },
  { label: 'Med', value: 7 },
  { label: 'Bold', value: 11 },
] as const;

function countPoints(strokes: readonly DoodleStroke[]): number {
  return strokes.reduce((sum, s) => sum + s.points.length / 2, 0);
}

export function DoodlePad({
  disabled,
  cooldownSec,
  moderation,
  onSubmit,
}: {
  disabled: boolean;
  cooldownSec: number;
  moderation: 'queue' | 'auto';
  onSubmit: (strokes: DoodleStroke[]) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [strokes, setStrokes] = useState<DoodleStroke[]>([]);
  const [color, setColor] = useState(0);
  const [width, setWidth] = useState(7);
  const activeRef = useRef<DoodleStroke | null>(null);

  const totalPoints = countPoints(strokes);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#07070a';
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      ctx.strokeStyle = COLORS[s.color] ?? COLORS[0];
      ctx.lineWidth = s.width;
      ctx.beginPath();
      for (let i = 0; i < s.points.length; i += 2) {
        const x = s.points[i];
        const y = s.points[i + 1];
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      if (s.points.length === 2) ctx.lineTo(s.points[0] + 0.5, s.points[1]);
      ctx.stroke();
    }
  }, [strokes]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(4, Math.min(SIZE - 4, ((e.clientX - rect.left) / rect.width) * SIZE));
    const y = Math.max(4, Math.min(SIZE - 4, ((e.clientY - rect.top) / rect.height) * SIZE));
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || strokes.length >= MAX_STROKES || totalPoints >= MAX_POINTS) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = toCanvasPoint(e);
    const next: DoodleStroke = { color, width, points: [x, y] };
    activeRef.current = next;
    setStrokes((prev) => [...prev, next]);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = activeRef.current;
    if (!cur) return;
    if (countPoints(strokes) >= MAX_POINTS) return;
    const [x, y] = toCanvasPoint(e);
    const len = cur.points.length;
    const dx = x - cur.points[len - 2];
    const dy = y - cur.points[len - 1];
    // Skip micro-jitter so strokes stay smooth and compact.
    if (dx * dx + dy * dy < 16) return;
    cur.points.push(x, y);
    setStrokes((prev) => prev.slice());
  };

  const finishStroke = () => {
    activeRef.current = null;
  };

  const submit = () => {
    if (disabled || cooldownSec > 0 || strokes.length === 0) return;
    onSubmit(strokes);
    setStrokes([]);
  };

  return (
    <div className="play-doodle-studio">
      <div className="play-canvas-wrap">
        <canvas
          ref={canvasRef}
          width={SIZE}
          height={SIZE}
          className="play-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        />
      </div>

      <div className="play-toolbar">
        <div className="play-swatches" role="radiogroup" aria-label="Stroke color">
          {COLORS.map((hex, i) => (
            <button
              key={hex}
              type="button"
              className={color === i ? 'play-swatch active' : 'play-swatch'}
              style={{ background: hex }}
              aria-label={`Color ${i + 1}`}
              disabled={disabled}
              onClick={() => setColor(i)}
            />
          ))}
        </div>
        <div className="play-inline">
          {WIDTHS.map((w) => (
            <button
              key={w.label}
              type="button"
              className={width === w.value ? 'play-mini active' : 'play-mini'}
              disabled={disabled}
              onClick={() => setWidth(w.value)}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      <div className="play-toolbar">
        <div className="play-inline">
          <button
            type="button"
            className="play-mini"
            disabled={strokes.length === 0}
            onClick={() => setStrokes((prev) => prev.slice(0, -1))}
          >
            Undo
          </button>
          <button
            type="button"
            className="play-mini"
            disabled={strokes.length === 0}
            onClick={() => setStrokes([])}
          >
            Clear
          </button>
          <span className="play-meta">
            {strokes.length}/{MAX_STROKES}
          </span>
        </div>

        <button
          type="button"
          className="play-btn primary"
          disabled={disabled || cooldownSec > 0 || strokes.length === 0}
          onClick={submit}
        >
          {cooldownSec > 0 ? `Wait ${cooldownSec}s` : moderation === 'queue' ? 'Send for approval' : 'Send doodle'}
        </button>
      </div>
    </div>
  );
}
