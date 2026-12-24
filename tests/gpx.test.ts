import { describe, expect, it } from 'vitest';
import { parseGpx, parseLogFile } from '../src/core/gpx';

const pt = (lat: number, sec: number, ele = 10) =>
  `<trkpt lat="${lat}" lon="130.84"><ele>${ele}</ele><time>2026-11-10T12:00:${String(sec).padStart(2, '0')}.000Z</time></trkpt>`;
const gpx = (body: string) => `<?xml version="1.0"?><gpx><trk><trkseg>${body}</trkseg></trk></gpx>`;

describe('parseGpx', () => {
  it('位置・時刻・高度を読み、速度を位置から計算する', () => {
    // 緯度 0.0001 度 ≒ 11.1 m を 1 秒ごと ≒ 40 km/h
    const log = parseGpx(gpx([0, 1, 2, 3, 4, 5].map((i) => pt(33.87 + i * 0.0001, i)).join('')), 'a.gpx');
    expect(Array.from(log.t)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(log.startEpochMs).toBe(Date.UTC(2026, 10, 10, 12, 0, 0));
    expect(log.height?.length).toBe(6);
    for (const v of log.speed) expect(v).toBeCloseTo(39.9, 0);
  });

  it('時刻が進まない点と、時刻の無い点は捨てる', () => {
    const log = parseGpx(gpx(pt(33.87, 0) + pt(33.8701, 0) + '<trkpt lat="33.9" lon="130.8"/>' + pt(33.8702, 10)));
    expect(log.t.length).toBe(2);
    expect(log.speed[0]).toBeGreaterThan(0);   // 間隔が長くても、隣の点との間で計算する
  });

  it('走行軌跡が無ければ読み込めない', () => {
    expect(() => parseGpx(gpx(''))).toThrow(/trkpt/);
  });

  it('拡張子で見分ける', () => {
    expect(parseLogFile(gpx(pt(33.87, 0) + pt(33.8701, 1)), 'A.GPX').t.length).toBe(2);
    expect(() => parseLogFile(gpx(''), 'a.vbo')).toThrow(/\.vbo/);
  });
});
