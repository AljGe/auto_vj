import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DRGB_MAX_LEDS,
  detectWled,
  encodeDnrgb,
  encodeDrgb,
  encodeRealtime,
  initialWledState,
  MAX_WLED_LEDS,
  renderBar,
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
});
