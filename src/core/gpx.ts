import type { TrackLog } from './types';
import { metersPerDegree } from './geo';
import { parseVbo } from './vbo';

/**
 * .gpx(GPX 1.1。Garmin Connect の書き出しなど)パーサ。走行軌跡(<trkpt>)の位置・時刻・高度を読む。
 * - 時刻の無い点は使わない。時刻が進まない点も捨てる
 * - 速度の値は持たないので、位置と時刻から計算する(前後 SPEED_HALF_S 秒の道のり ÷ 時間)
 */

/** 速度を計算するときに、前後それぞれに見る時間(秒) */
export const SPEED_HALF_S = 2;

const POINT_RE = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/g;

function attr(attrs: string, name: string): number {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`));
  return m && m[1].trim() ? Number(m[1]) : NaN;
}

function speedsKmh(t: Float64Array, lat: Float64Array, lon: Float64Array): Float64Array {
  const n = t.length;
  const m = metersPerDegree(lat[0]);
  const dist = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    dist[i] = dist[i - 1] + Math.hypot((lon[i] - lon[i - 1]) * m.lon, (lat[i] - lat[i - 1]) * m.lat);
  }
  const out = new Float64Array(n);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    while (a < i - 1 && t[i] - t[a] > SPEED_HALF_S) a++;
    if (b < i + 1) b = Math.min(n - 1, i + 1);
    while (b < n - 1 && t[b + 1] - t[i] <= SPEED_HALF_S) b++;
    out[i] = ((dist[b] - dist[a]) / (t[b] - t[a])) * 3.6;
  }
  return out;
}

export function parseGpx(text: string, fileName = ''): TrackLog {
  const T: number[] = [], LAT: number[] = [], LON: number[] = [], HGT: number[] = [];
  for (const p of text.matchAll(POINT_RE)) {
    const lat = attr(p[1], 'lat'), lon = attr(p[1], 'lon');
    const body = p[2] ?? '';
    const ms = Date.parse(body.match(/<time>\s*([^<]+?)\s*<\/time>/)?.[1] ?? '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ms)) continue;
    if (T.length && ms <= T[T.length - 1]) continue;
    T.push(ms); LAT.push(lat); LON.push(lon);
    const ele = body.match(/<ele>\s*([^<]+?)\s*<\/ele>/)?.[1];
    HGT.push(ele === undefined ? NaN : Number(ele));
  }
  if (T.length < 2) throw new Error('.gpx に時刻つきの走行軌跡(trkpt)がありません');

  const startEpochMs = T[0];
  const d = new Date(startEpochMs);
  const t = Float64Array.from(T, (v) => (v - startEpochMs) / 1000);
  const lat = Float64Array.from(LAT), lon = Float64Array.from(LON);
  const log: TrackLog = {
    fileName,
    createdUtc: {
      year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
      hour: d.getUTCHours(), minute: d.getUTCMinutes(), second: d.getUTCSeconds(),
    },
    startEpochMs,
    columns: [], comments: [],
    t, lat, lon, speed: speedsKmh(t, lat, lon),
  };
  if (HGT.every(Number.isFinite)) log.height = Float64Array.from(HGT);
  return log;
}

/** 走行ログのファイルを、拡張子で見分けて読む(.gpx 以外は .vbo として読む) */
export function parseLogFile(text: string, fileName = ''): TrackLog {
  return /\.gpx$/i.test(fileName) ? parseGpx(text, fileName) : parseVbo(text, fileName);
}
