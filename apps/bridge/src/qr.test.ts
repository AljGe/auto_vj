import { describe, expect, it } from 'vitest';
import { encodeQr, renderQrTerminal } from './qr';
import { detectLanIpv4, generateSessionPin } from './lan';

describe('qr encoder', () => {
  it('encodes short URLs into a valid Version 1-6 matrix with finder and timing patterns', () => {
    const rows = encodeQr('http://192.168.1.50:8787/vj/?token=482917');
    // 41 bytes -> Version 3 (29x29) at ECC-M (capacity 42 bytes).
    expect(rows.length).toBe(29);
    for (const row of rows) {
      expect(row.length).toBe(29);
      expect(/^[01]+$/.test(row)).toBe(true);
    }
    // Top-left 7x7 finder outer border is solid dark ('1').
    expect(rows[0].slice(0, 7)).toBe('1111111');
    expect(rows[6].slice(0, 7)).toBe('1111111');
    expect(rows[1].slice(0, 7)).toBe('1000001');
    expect(rows[3].slice(0, 7)).toBe('1011101');
    // White separator around finder.
    expect(rows[7].slice(0, 8)).toBe('00000000');
    // Horizontal timing pattern on row 6 between columns 8 and n-9.
    for (let x = 8; x < rows.length - 8; x++) {
      expect(rows[6][x]).toBe(x % 2 === 0 ? '1' : '0');
    }
    // Fixed dark module at (8, n - 8).
    expect(rows[rows.length - 8][8]).toBe('1');
  });

  it('scales cleanly across versions 1..6 and rejects oversized strings', () => {
    expect(encodeQr('hello').length).toBe(21); // V1
    expect(encodeQr('a'.repeat(26)).length).toBe(25); // V2
    expect(encodeQr('a'.repeat(60)).length).toBe(33); // V4
    expect(encodeQr('a'.repeat(106)).length).toBe(41); // V6
    expect(() => encodeQr('a'.repeat(107))).toThrow(/too long/);
  });

  it('renders compact terminal half-block art', () => {
    const art = renderQrTerminal(encodeQr('http://192.168.1.10:8787/play'));
    const lines = art.split('\n');
    expect(lines.length).toBeGreaterThan(10);
    expect(lines[0]).toMatch(/^█+$/);
  });
});

describe('lan helpers', () => {
  it('prefers physical Ethernet private IPv4 over virtual and Wi-Fi interfaces', () => {
    const ip = detectLanIpv4({
      lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
      'vEthernet (WSL)': [{ address: '172.24.16.1', netmask: '255.255.240.0', family: 'IPv4', mac: '00:00:00:00:00:01', internal: false, cidr: '172.24.16.1/20' }],
      'Wi-Fi': [{ address: '192.168.1.88', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:02', internal: false, cidr: '192.168.1.88/24' }],
      Ethernet: [{ address: '192.168.1.50', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:03', internal: false, cidr: '192.168.1.50/24' }],
    });
    expect(ip).toBe('192.168.1.50');
  });

  it('generates 6-digit numeric session PINs', () => {
    const pin = generateSessionPin();
    expect(pin).toMatch(/^\d{6}$/);
  });
});
