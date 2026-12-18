import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPartyPresets,
  compositeWithPowerBudget,
  DEFAULT_POWER_CONFIG,
  defaultRigForHardware,
  DRGB_MAX_LEDS,
  DRGBW_MAX_LEDS,
  detectWled,
  encodeDnrgb,
  encodeDrgb,
  encodeDrgbw,
  encodeRealtime,
  encodeRealtimeRgbw,
  estimateRgbwCurrentMa,
  initialWledState,
  MAX_WLED_LEDS,
  PARTY_ROD_ROOM_RIG,
  renderBar,
  renderRigRgbw,
  WledController,
  WledSink,
  type Rgb,
  type WledTarget,
  type WledState,
} from './wled';

function state(overrides: Partial<WledState> = {}): WledState {
  return { ...initialWledState(), mid: 0.5, air: 0.2, ...overrides };
}

const RED: Rgb[] = [
  [0.4, 0.0, 0.0],
  [0.8, 0.0, 0.0],
  [1.0, 0.0, 0.0],
  [1.0, 0.2, 0.2],
];
const BLUE: Rgb[] = [
  [0.0, 0.0, 0.4],
  [0.0, 0.0, 0.8],
  [0.0, 0.0, 1.0],
  [0.2, 0.2, 1.0],
];

describe('WLED packets', () => {
  it('encodes DRGB with the realtime header and timeout', () => {
    const packet = encodeDrgb(new Uint8Array([1, 2, 3, 4, 5, 6]), 2);
    expect(packet[0]).toBe(2);
    expect(packet[1]).toBe(2);
    expect(packet.length).toBe(2 + 6);
    expect([...packet.subarray(2)]).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('refuses a DRGB packet past 490 LEDs', () => {
    expect(() => encodeDrgb(new Uint8Array((DRGB_MAX_LEDS + 1) * 3))).toThrow(/490/);
  });

  it('chunks DNRGB at 490 LEDs with the start index', () => {
    const leds = DRGB_MAX_LEDS + 10;
    const packets = encodeDnrgb(new Uint8Array(leds * 3).fill(7), 2);
    expect(packets).toHaveLength(2);
    expect(packets[0][0]).toBe(4);
    expect(packets[0][2]).toBe(0);
    expect(packets[0][3]).toBe(0);
    expect(packets[0].length).toBe(4 + DRGB_MAX_LEDS * 3);
    expect(packets[1][2]).toBe(Math.floor(DRGB_MAX_LEDS / 256));
    expect(packets[1][3]).toBe(DRGB_MAX_LEDS % 256);
    expect(packets[1].length).toBe(4 + 10 * 3);
  });

  it('picks DRGB for a small bar and DNRGB for a large one', () => {
    expect(encodeRealtime(new Uint8Array(42 * 3))[0][0]).toBe(2);
    expect(encodeRealtime(new Uint8Array((DRGB_MAX_LEDS + 1) * 3))[0][0]).toBe(4);
  });
});

describe('renderBar', () => {
  it('is black during a blackout', () => {
    const rgb = renderBar(state({ blackout: true }), 0, 8);
    expect(rgb.every((value) => value === 0)).toBe(true);
  });

  it('moves the chase head with the beat phase', () => {
    const at = state({ beatDueMs: 0, periodMs: 1000, bpm: 60 });
    const start = renderBar(at, 0, 42);
    const middle = renderBar(at, 500, 42);
    // Green carries the GROOVE palette; the head is the brightest point.
    expect(start[1]).toBeGreaterThan(start[41 * 3 + 1]);
    expect(middle[20 * 3 + 1]).toBeGreaterThan(middle[1]);
  });

  it('gates a strobe at its capped rate', () => {
    const strobe = state({ bpm: 120, strobe: { on: true, subdivision: 1, maxHz: 3 } });
    expect(renderBar(strobe, 0, 4)[2]).toBe(230);
    expect(renderBar(strobe, 250, 4)[2]).toBe(0);
    expect(renderBar(strobe, 500, 4)[2]).toBe(230);
  });

  it('uses the palette stops for the wash and chase', () => {
    const red = state({ paletteFrom: RED, paletteTo: RED, paletteDurMs: 0 });
    const blue = state({ paletteFrom: BLUE, paletteTo: BLUE, paletteDurMs: 0 });
    expect(renderBar(red, 0, 4)[0]).toBeGreaterThan(renderBar(blue, 0, 4)[0]);
  });

  it('crossfades the palette over the transition window', () => {
    const s = state({ paletteFrom: BLUE, paletteTo: RED, paletteStartMs: 0, paletteDurMs: 1000 });
    const start = renderBar(s, 0, 4);
    const end = renderBar(s, 1000, 4);
    expect(end[0]).toBeGreaterThan(start[0]);
  });

  it('changes the motion with the pattern family', () => {
    const chase = renderBar(state({ pattern: 'chase', beatDueMs: 0, periodMs: 1000 }), 250, 16);
    const bars = renderBar(state({ pattern: 'bars', beatDueMs: 0, periodMs: 1000 }), 250, 16);
    expect([...chase]).not.toEqual([...bars]);
  });

  it('marks a cut with its transition effect', () => {
    const s = state({ cut: { fx: 'wipe', dueMs: 0 } });
    const atCut = renderBar(s, 0, 16);
    const after = renderBar(s, 400, 16);
    expect(atCut.some((value) => value > 200)).toBe(true);
    expect([...atCut]).not.toEqual([...after]);
  });

  it('renders nothing for a non-finite LED count', () => {
    expect(renderBar(state(), 0, Infinity)).toHaveLength(0);
    expect(renderBar(state(), 0, NaN)).toHaveLength(0);
  });

  it('caps the LED count at MAX_WLED_LEDS', () => {
    expect(renderBar(state(), 0, 1e9)).toHaveLength(MAX_WLED_LEDS * 3);
  });
});

describe('WledSink', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('turns a beat and envelopes into a DRGB packet', () => {
    const sent: Buffer[] = [];
    const sink = new WledSink({ leds: 8, send: (packet) => sent.push(packet), now: () => 0 });
    sink.handle({ t: 'beat', leadMs: 0, bpm: 120, downbeat: true }, 0);
    sink.handle({ t: 'env', kick: 1, snare: 0, mid: 0.5, air: 0.2 }, 0);
    const packets = sink.packets(0);
    expect(packets).toHaveLength(1);
    expect(packets[0][0]).toBe(2);
    expect(packets[0].length).toBe(2 + 8 * 3);
    expect(packets[0].subarray(2).some((value) => value > 0)).toBe(true);
  });

  it('caps an absurd LED count instead of allocating it', () => {
    const sink = new WledSink({ leds: 1e9, send: () => {}, now: () => 0 });
    expect(sink.frame(0)).toHaveLength(MAX_WLED_LEDS * 3);
  });

  it('holds a cue until its lead time', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle({ t: 'cue', leadMs: 100, name: 'blackout', detail: 'on' }, 0);
    expect(sink.packets(50)[0].subarray(2).some((value) => value > 0)).toBe(true);
    expect(sink.packets(100)[0].subarray(2).every((value) => value === 0)).toBe(true);
  });

  it('applies a strobe cue', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle({ t: 'cue', leadMs: 0, name: 'strobe', detail: 'on:1:3' }, 0);
    expect(sink.packets(0)[0][2]).toBe(230);
    expect(sink.packets(250)[0][2]).toBe(0);
  });

  it('takes the palette and modulators from a mod message', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle(
      {
        t: 'mod',
        state: 'PEAK',
        tension: 0.5,
        palette: RED,
        zoom: 1.1,
        contrast: 1.2,
        saturation: 1.1,
        bloom: 1.2,
      },
      0,
    );
    expect(sink.state.paletteTo[2][0]).toBeCloseTo(1, 5);
    expect(sink.state.zoom).toBeCloseTo(1.1, 5);
    expect(sink.state.contrast).toBeCloseTo(1.2, 5);
    expect(sink.state.bloom).toBeCloseTo(1.2, 5);
  });

  it('takes the bar palette from sampled scene colours', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle({ t: 'colors', palette: RED }, 0);
    expect(sink.state.paletteTo[2][0]).toBeCloseTo(1, 5);
    const rgb = sink.frame(2000);
    expect(rgb[0]).toBeGreaterThan(rgb[2]);
  });

  it('keeps the sampled palette over a director mod for the hold window', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle({ t: 'colors', palette: RED }, 0);
    sink.handle(
      { t: 'mod', state: 'PEAK', tension: 0, palette: BLUE, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7 },
      500,
    );
    expect(sink.state.paletteTo[2][0]).toBeCloseTo(1, 5);
    expect(sink.state.paletteTo[2][2]).toBeCloseTo(0, 5);
  });

  it('falls back to the director palette once the samples stop', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle({ t: 'colors', palette: RED }, 0);
    sink.handle(
      { t: 'mod', state: 'PEAK', tension: 0, palette: BLUE, zoom: 1, contrast: 1, saturation: 1, bloom: 0.7 },
      2500,
    );
    expect(sink.state.paletteTo[2][2]).toBeCloseTo(1, 5);
  });

  it('switches the pattern and marks the cut on a cut cue', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    sink.handle(
      {
        t: 'cue',
        leadMs: 0,
        name: 'cut',
        detail: 'tunnel',
        scene: 'tunnel',
        style: 'warehouse',
        fx: 'wipe',
        transition: 'xfade',
      },
      0,
    );
    sink.packets(0);
    expect(sink.state.pattern).toBe('bars');
    expect(sink.state.cut?.fx).toBe('wipe');

    sink.handle({ t: 'cue', leadMs: 0, name: 'cut', detail: 'bloom-chain', scene: 'bloom-chain', style: 'bloom', fx: 'petal-unfurl', transition: 'xfade' }, 0);
    sink.packets(0);
    expect(sink.state.pattern).toBe('sparkle');
    expect(sink.state.cut?.fx).toBe('petal-unfurl');
    // Center-out bloom cut marker peaks near the centre (LED 1 of 4) early in the cut.
    const bloomFrame = sink.frame(20);
    const midLum = bloomFrame[1 * 3] + bloomFrame[1 * 3 + 1] + bloomFrame[1 * 3 + 2];
    const edgeLum = bloomFrame[0] + bloomFrame[1] + bloomFrame[2];
    expect(midLum).toBeGreaterThan(edgeLum);

    sink.handle({ t: 'cue', leadMs: 0, name: 'cut', detail: 'suburb-portal', scene: 'suburb-portal', style: 'inner-landscape', fx: 'portal-veil', transition: 'xfade' }, 1000);
    sink.packets(1000);
    expect(sink.state.pattern).toBe('orbit');
    expect(sink.state.cut?.fx).toBe('portal-veil');
    const innerFrame = sink.frame(1020);
    const inMid = innerFrame[1 * 3] + innerFrame[1 * 3 + 1] + innerFrame[1 * 3 + 2];
    const inEdge = innerFrame[0] + innerFrame[1] + innerFrame[2];
    expect(inMid).toBeGreaterThan(inEdge);
  });

  it('shifts the render clock by the WLED offset', () => {
    const sink = new WledSink({ leds: 8, send: () => {}, now: () => 0 });
    sink.handle({ t: 'beat', leadMs: 0, bpm: 120, downbeat: true }, 0);
    sink.handle({ t: 'env', kick: 0, snare: 0, mid: 0.5, air: 0.2 }, 0);
    const noOffset = sink.frame(250);
    sink.handle({ t: 'wled', offsetMs: 250 }, 0);
    const offset = sink.frame(250);
    expect([...noOffset]).not.toEqual([...offset]);
    expect(offset[1]).toBeGreaterThan(offset[7 * 3 + 1]);
  });

  it('samples the envelopes at the shifted time', () => {
    const sink = new WledSink({ leds: 8, send: () => {}, now: () => 0 });
    sink.handle({ t: 'env', kick: 1, snare: 0, mid: 0.5, air: 0.2 }, 0);
    sink.handle({ t: 'env', kick: 0, snare: 0, mid: 0.5, air: 0.2 }, 100);
    const latest = sink.frame(100);
    sink.handle({ t: 'wled', offsetMs: 100 }, 0);
    const shifted = sink.frame(100);
    expect([...latest]).not.toEqual([...shifted]);
    expect(shifted[3]).toBeGreaterThan(latest[3]);
  });

  it('scales the frame with the WLED brightness', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    const dim: Rgb[] = [
      [0.1, 0.1, 0.1],
      [0.2, 0.2, 0.2],
      [0.3, 0.3, 0.3],
      [0.4, 0.4, 0.4],
    ];
    sink.state.paletteFrom = dim;
    sink.state.paletteTo = dim;
    sink.state.paletteDurMs = 0;
    sink.handle({ t: 'env', kick: 0, snare: 0, mid: 0.5, air: 0.2 }, 0);
    const full = sink.frame(0);
    sink.handle({ t: 'wled', brightness: 0.5 }, 0);
    const half = sink.frame(0);
    expect(half[1]).toBeLessThan(full[1]);
    expect(half[1]).toBeCloseTo(Math.round(full[1] * 0.5), 0);
  });

  it('sends frames on its own timer and stops on close', () => {
    vi.useFakeTimers();
    const sent: Buffer[] = [];
    let now = 0;
    const sink = new WledSink({ leds: 4, fps: 40, send: (packet) => sent.push(packet), now: () => now });
    sink.start();
    now = 25;
    vi.advanceTimersByTime(25);
    expect(sent).toHaveLength(1);
    now = 50;
    vi.advanceTimersByTime(25);
    expect(sent).toHaveLength(2);
    sink.close();
    now = 75;
    vi.advanceTimersByTime(25);
    expect(sent).toHaveLength(2);
  });

  it('rejects text that is not a message object', () => {
    const sink = new WledSink({ leds: 4, send: () => {}, now: () => 0 });
    expect(() => sink.onMessage('{"t":1}', 0)).toThrow();
    expect(() => sink.onMessage('[]', 0)).toThrow();
  });
});

describe('WledController', () => {
  it('starts and stops the sink with the target', () => {
    const controller = new WledController();
    expect(controller.current).toBeNull();
    controller.setTarget({ host: '127.0.0.1', port: 21324, leds: 8 });
    expect(controller.current).toEqual({ host: '127.0.0.1', port: 21324, leds: 8 });
    controller.handle({ t: 'beat', leadMs: 0, bpm: 120, downbeat: true }, 0);
    controller.close();
    expect(controller.current).toBeNull();
  });

  it('sets and reads the device brightness through the JSON API', async () => {
    const received: unknown[] = [];
    const server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/json/state') {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          received.push(JSON.parse(body));
          res.setHeader('Content-Type', 'application/json');
          res.end('{"bri":128}');
        });
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end('{"bri":128}');
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const httpPort = (server.address() as AddressInfo).port;
    const controller = new WledController();
    controller.setTarget({ host: '127.0.0.1', httpPort, port: 21324, leds: 8 });
    try {
      expect(await controller.setDeviceBrightness(0.5)).toBe(true);
      expect(received).toEqual([{ bri: 128 }]);
      expect(await controller.deviceBrightness()).toBeCloseTo(128 / 255, 5);
    } finally {
      controller.close();
      server.close();
    }
  });

  it('reports the target unreachable after consecutive failures and recovers', async () => {
    let up = true;
    const server = createServer((_req, res) => {
      if (!up) {
        res.statusCode = 503;
        res.end();
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ leds: { count: 8 }, udpport: 21324 }));
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const httpPort = (server.address() as AddressInfo).port;
    const lost: WledTarget[] = [];
    const controller = new WledController({
      healthIntervalMs: 20,
      healthFailures: 2,
      onUnreachable: (target) => lost.push(target),
    });
    controller.setTarget({ host: '127.0.0.1', httpPort, port: 21324, leds: 8 });
    try {
      await vi.waitFor(() => expect(controller.health.reachable).toBe(true), {
        timeout: 2000,
        interval: 10,
      });
      up = false;
      await vi.waitFor(() => expect(controller.health.reachable).toBe(false), {
        timeout: 2000,
        interval: 10,
      });
      expect(lost.length).toBeGreaterThanOrEqual(1);
      expect(lost[0]).toMatchObject({ host: '127.0.0.1', leds: 8 });
      up = true;
      await vi.waitFor(() => expect(controller.health.reachable).toBe(true), {
        timeout: 2000,
        interval: 10,
      });
    } finally {
      controller.close();
      server.close();
    }
  });
});

describe('detectWled', () => {
  it('reads the LED count and UDP port from /json/info', async () => {
    const server = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ leds: { count: 42 }, udpport: 21324 }));
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const port = (server.address() as AddressInfo).port;
    try {
      expect(await detectWled('127.0.0.1', port)).toEqual({ leds: 42, udpPort: 21324 });
    } finally {
      server.close();
    }
  });

  it('reads the MAC and name for identity matching', async () => {
    const server = createServer((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          leds: { count: 42 },
          udpport: 21324,
          mac: 'AA:BB:CC:DD:EE:FF',
          name: 'Bar',
        }),
      );
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const port = (server.address() as AddressInfo).port;
    try {
      expect(await detectWled('127.0.0.1', port)).toEqual({
        leds: 42,
        udpPort: 21324,
        mac: 'AA:BB:CC:DD:EE:FF',
        name: 'Bar',
      });
    } finally {
      server.close();
    }
  });

  it('bounds the UDP port it reads', async () => {
    const serve = async (udpport: number): Promise<number> => {
      const server = createServer((_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ leds: { count: 42 }, udpport }));
      });
      const listening = Promise.withResolvers<void>();
      server.listen(0, '127.0.0.1', () => listening.resolve());
      await listening.promise;
      const port = (server.address() as AddressInfo).port;
      try {
        const device = await detectWled('127.0.0.1', port);
        return device?.udpPort ?? 0;
      } finally {
        server.close();
      }
    };
    expect(await serve(70000)).toBe(65535);
    expect(await serve(21324.5)).toBe(21324);
  });

  it('returns null when the device is unreachable', async () => {
    expect(await detectWled('127.0.0.1', 1, 200)).toBeNull();
  });

  it('reads RGBW, power ceiling and multi-bus geometry from /json/info and /json/cfg', async () => {
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/json/cfg') {
        res.end(
          JSON.stringify({
            hw: {
              led: {
                ins: [
                  { start: 0, len: 42, rev: false, ledma: 75 },
                  { start: 42, len: 100, rev: false, ledma: 75 },
                ],
              },
            },
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          leds: { count: 142, rgbw: true, maxpwr: 2050, fps: 42 },
          udpport: 21324,
          mac: 'd48c4934f08c',
          name: 'WLED',
        }),
      );
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const port = (server.address() as AddressInfo).port;
    try {
      const detected = await detectWled('127.0.0.1', port);
      expect(detected).toEqual({
        leds: 142,
        udpPort: 21324,
        mac: 'd48c4934f08c',
        name: 'WLED',
        rgbw: true,
        maxPowerMa: 2050,
        ledMa: 75,
        fps: 42,
        buses: [
          { start: 0, len: 42, reverse: false, ledMa: 75 },
          { start: 42, len: 100, reverse: false, ledMa: 75 },
        ],
      });
      expect(defaultRigForHardware(detected!.leds, detected!.rgbw, detected!.buses)).toEqual(PARTY_ROD_ROOM_RIG);
    } finally {
      server.close();
    }
  });
});

describe('DRGBW and 3-zone RGBW party rig', () => {
  it('encodes DRGBW packets and falls back to DNRGB past 367 LEDs', () => {
    const packet = encodeDrgbw(new Uint8Array([10, 20, 30, 255, 0, 0, 0, 128]), 2);
    expect(packet[0]).toBe(3);
    expect(packet[1]).toBe(2);
    expect(packet.length).toBe(2 + 8);
    expect([...packet.subarray(2)]).toEqual([10, 20, 30, 255, 0, 0, 0, 128]);
    expect(() => encodeDrgbw(new Uint8Array((DRGBW_MAX_LEDS + 1) * 4))).toThrow(/367/);
    const big = encodeRealtimeRgbw(new Uint8Array((DRGBW_MAX_LEDS + 10) * 4).fill(100));
    expect(big[0][0]).toBe(4);
  });

  it('ducks background wash before hero accents to stay under the 2050 mA ABL ceiling', () => {
    const n = 142;
    const wash = new Float32Array(n * 4).fill(1); // ~10,650 mA if unbudgeted
    const accent = new Float32Array(n * 4);
    // Pure-W hero blinder on pixel 10 (center of Upper Rod).
    accent[10 * 4 + 3] = 1;
    const out = compositeWithPowerBudget(wash, accent, 1, DEFAULT_POWER_CONFIG);
    const ma = estimateRgbwCurrentMa(out, DEFAULT_POWER_CONFIG);
    expect(ma).toBeLessThanOrEqual(DEFAULT_POWER_CONFIG.maxPowerMa + 1);
    // Protected pure-W accent stays at 100% (255), while room wash is ducked down.
    expect(out[10 * 4 + 3]).toBe(255);
    expect(out[80 * 4]).toBeLessThan(120);
  });

  it('renders pure-W flash-safe strobes without RGB bleed or exceeding ABL', () => {
    const s = state({ bpm: 150, strobe: { on: true, subdivision: 4, maxHz: 3 } });
    // At 3 Hz cap, t=0 is lit, t=170ms is dark, t=340ms is lit again.
    const lit = renderRigRgbw(s, 0, 142, PARTY_ROD_ROOM_RIG, s, 1, DEFAULT_POWER_CONFIG);
    const dark = renderRigRgbw(s, 170, 142, PARTY_ROD_ROOM_RIG, s, 1, DEFAULT_POWER_CONFIG);
    expect(dark.every((v) => v === 0)).toBe(true);
    // Every lit rod pixel uses pure W (R=G=B=0, W=255).
    for (let i = 0; i < 42; i++) {
      expect(lit[i * 4]).toBe(0);
      expect(lit[i * 4 + 1]).toBe(0);
      expect(lit[i * 4 + 2]).toBe(0);
      expect(lit[i * 4 + 3]).toBe(255);
    }
    expect(estimateRgbwCurrentMa(lit, DEFAULT_POWER_CONFIG)).toBeLessThanOrEqual(DEFAULT_POWER_CONFIG.maxPowerMa + 1);
  });

  it('propagates a Front->Back pure-W shockwave on DROP and stays within ABL across all states', () => {
    const states: WledState['director'][] = ['AMBIENT', 'GROOVE', 'BUILDUP', 'DROP', 'PEAK', 'COOLDOWN'];
    for (const director of states) {
      const s = state({
        director,
        beatDueMs: 0,
        periodMs: 500,
        downbeatDueMs: 0,
        dropDueMs: director === 'DROP' ? 0 : null,
        kick: 1,
        snare: 0.9,
        mid: 0.8,
        air: 0.8,
        tension: 0.9,
        paletteFrom: RED,
        paletteTo: RED,
      });
      const frame = renderRigRgbw(s, 60, 142, PARTY_ROD_ROOM_RIG, s, 1, DEFAULT_POWER_CONFIG);
      expect(estimateRgbwCurrentMa(frame, DEFAULT_POWER_CONFIG)).toBeLessThanOrEqual(
        DEFAULT_POWER_CONFIG.maxPowerMa + 1,
      );
    }

    // Verify DROP shockwave starts at Front (px 42) and moves toward Back (px 141).
    const dropState = state({ director: 'DROP', beatDueMs: 0, periodMs: 500, dropDueMs: 0, kick: 1 });
    const early = renderRigRgbw(dropState, 80, 142, PARTY_ROD_ROOM_RIG, dropState, 1, DEFAULT_POWER_CONFIG);
    const late = renderRigRgbw(dropState, 560, 142, PARTY_ROD_ROOM_RIG, dropState, 1, DEFAULT_POWER_CONFIG);
    const frontEarlyW = early[48 * 4 + 3];
    const backEarlyW = early[130 * 4 + 3];
    const backLateW = late[122 * 4 + 3];
    expect(frontEarlyW).toBeGreaterThan(backEarlyW);
    expect(backLateW).toBeGreaterThan(backEarlyW);
  });

  it('compresses to a dark pre-drop vacuum with a central rod pinpoint when dropIn <= 1', () => {
    const s = state({
      director: 'BUILDUP',
      beatDueMs: 0,
      periodMs: 500,
      tension: 0.95,
      dropConf: 0.85,
      dropIn: 0.5,
      dropAtMs: 250,
    });
    const frame = renderRigRgbw(s, 0, 142, PARTY_ROD_ROOM_RIG, s, 1, DEFAULT_POWER_CONFIG);
    // Center of Upper Rod (px 10) has high pure-W pinpoint; back of room (px 135) is near black.
    expect(frame[10 * 4 + 3]).toBeGreaterThan(150);
    expect(frame[135 * 4] + frame[135 * 4 + 1] + frame[135 * 4 + 2] + frame[135 * 4 + 3]).toBeLessThan(20);
  });

  it('renders color-coded zones during zone test (Upper Cyan, Lower Magenta, Room Amber->Green White sweep)', () => {
    const s = state({ zoneTestStartMs: 0, zoneTestUntilMs: 6000 });
    const frame = renderRigRgbw(s, 100, 142, PARTY_ROD_ROOM_RIG, s, 1, DEFAULT_POWER_CONFIG);
    // Upper Rod (px 5): Cyan (G & B high, R=0)
    expect(frame[5 * 4]).toBe(0);
    expect(frame[5 * 4 + 1]).toBeGreaterThan(100);
    expect(frame[5 * 4 + 2]).toBeGreaterThan(100);
    // Lower Rod (px 26): Magenta (R & B high, G=0)
    expect(frame[26 * 4]).toBeGreaterThan(100);
    expect(frame[26 * 4 + 1]).toBe(0);
    expect(frame[26 * 4 + 2]).toBeGreaterThan(100);
    // Room front anchor (px 42): Warm Amber (R > G > 0)
    expect(frame[42 * 4]).toBeGreaterThan(frame[42 * 4 + 1]);
    // Room middle bed (px 90): Dim Blue so entire 5m strip reads alive
    expect(frame[90 * 4 + 2]).toBeGreaterThan(0);
    // Room back anchor (px 141): Green (G > R)
    expect(frame[141 * 4 + 1]).toBeGreaterThan(100);
    expect(frame[141 * 4]).toBe(0);
  });

  it('emits DRGB (Accurate auto-white) by default and raw DRGBW when autoWhiteMode is 0', () => {
    const accurateSink = new WledSink({
      leds: 142,
      rgbw: true,
      autoWhiteMode: 2,
      rig: PARTY_ROD_ROOM_RIG,
      power: DEFAULT_POWER_CONFIG,
      send: () => {},
      now: () => 0,
    });
    accurateSink.handle({ t: 'beat', leadMs: 0, bpm: 128, beatIndex: 4, barIndex: 1, downbeat: true }, 0);
    accurateSink.handle({ t: 'mod', state: 'PEAK', tension: 0.6, world: 'light', palette: RED }, 0);
    accurateSink.handle({ t: 'env', kick: 1, snare: 0.4, mid: 0.7, air: 0.5 }, 0);
    const drgbPackets = accurateSink.packets(0);
    expect(drgbPackets).toHaveLength(1);
    expect(drgbPackets[0][0]).toBe(2); // DRGB so WLED Accurate extracts min(R,G,B) -> pure W diode
    expect(drgbPackets[0].length).toBe(2 + 142 * 3);

    const manualSink = new WledSink({
      leds: 142,
      rgbw: true,
      autoWhiteMode: 0,
      rig: PARTY_ROD_ROOM_RIG,
      power: DEFAULT_POWER_CONFIG,
      send: () => {},
      now: () => 0,
    });
    manualSink.handle({ t: 'beat', leadMs: 0, bpm: 128, beatIndex: 4, barIndex: 1, downbeat: true }, 0);
    manualSink.handle({ t: 'mod', state: 'PEAK', tension: 0.6, world: 'light', palette: RED }, 0);
    manualSink.handle({ t: 'env', kick: 1, snare: 0.4, mid: 0.7, air: 0.5 }, 0);
    const drgbwPackets = manualSink.packets(0);
    expect(drgbwPackets).toHaveLength(1);
    expect(drgbwPackets[0][0]).toBe(3); // DRGBW
    expect(drgbwPackets[0].length).toBe(2 + 142 * 4);
  });

  it('builds 5 ABL-safe onboard fallback presets covering exact 3-zone boundaries', () => {
    const presets = buildPartyPresets(PARTY_ROD_ROOM_RIG);
    expect(presets.map((p) => p.psave)).toEqual([2, 3, 4, 5, 6]);
    for (const preset of presets) {
      expect(preset.seg[0]).toMatchObject({ id: 0, start: 0, stop: 21 });
      expect(preset.seg[1]).toMatchObject({ id: 1, start: 21, stop: 42 });
      expect(preset.seg[2]).toMatchObject({ id: 2, start: 42, stop: 142 });
    }
  });
});
