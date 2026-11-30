/**
 * 動画の書き出し(案件 34)の計算。画面に依存しない部分だけを置く。
 * 書き出すのは、比較画面の地図の上の表示(走行ライン・ラベル・セクターの箱)を背景なしで撮ったもの。
 * 動画編集ソフトで重ねる素材として、表示素材とグレースケール(透過用)の mp4 を 2 本作る
 */

/** 書き出す動画の形(480×480 の正方形・30fps。走行線の動画と速度グラフの動画で、同じ形。ビットレートは、ほかのアプリの書き出しの見本に合わせた) */
export const VIDEO = {
  width: 480,
  height: 480,
  fps: 30,
  bitrate: 370_000,
  /** 画面の拡大率を決める基準の大きさ(動画を 640×480 にしていたときの大きさ。走行線の動画は、この拡大率のまま左右を切り落として 480×480 にする) */
  zoomBasisW: 640,
  zoomBasisH: 480,
  /** キーフレームの間隔(コマ数。見本と同じ 10 秒ごと) */
  keyEvery: 300,
  /** 線(走行ライン・計測ライン・セクターの線・引き出し線)の太さの倍率(画面と同じ範囲を小さな動画に収めると細くなるため) */
  lineScale: 2,
  /** 引き出しラベルの文字の大きさの倍率 */
  labelScale: 4,
  /** 左上の速度・タイム差の文字の大きさの倍率(画面のラベルの文字に対して) */
  hudScale: 2,
  /** 車(三角形)の大きさの倍率 */
  carScale: 2,
} as const;

/** 長さ duration 秒を fps で区切ったコマの数(0 秒のコマと、最後のコマを含む) */
export function frameCount(duration: number, fps: number = VIDEO.fps): number {
  if (!(duration > 0) || !(fps > 0)) return 1;
  return Math.floor(duration * fps + 1e-6) + 1;
}

/**
 * 画面の地図(mapW×mapH)と同じ範囲が、書き出しの大きさ(W×H)に収まる拡大(縮小)の割合。
 * 縦横の比が違うときは、画面の範囲が全部入る方(小さい方)に合わせる(はみ出さず、片方に余白ができる)
 */
export function exportScale(mapW: number, mapH: number, W: number = VIDEO.width, H: number = VIDEO.height): number {
  if (!(mapW > 0) || !(mapH > 0)) return 1;
  return Math.min(W / mapW, H / mapH);
}

/**
 * 撮った画像(BGRA。色はアルファを掛けた値 = 黒の上に置いた色)を、表示素材の I420(BT.709・テレビレンジ)にする。
 * out を渡すと、その配列に書く(コマごとに配列を作り直さないため)
 */
export function bgraToI420(src: Uint8Array, w: number, h: number, out?: Uint8Array): Uint8Array {
  const ySize = w * h, cw = w >> 1, ch = h >> 1;
  const dst = out ?? new Uint8Array(ySize + 2 * cw * ch);
  // BT.709 の係数。Y は 16〜235、Cb・Cr は 16〜240(テレビレンジ)
  const ky = 219 / 255, kc = 224 / 255;
  for (let i = 0, p = 0; i < ySize; i++, p += 4) {
    const b = src[p], g = src[p + 1], r = src[p + 2];
    dst[i] = (16 + (0.2126 * r + 0.7152 * g + 0.0722 * b) * ky + 0.5) | 0;
  }
  const uo = ySize, vo = ySize + cw * ch;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      // 2×2 の画素の平均
      const p0 = ((2 * y) * w + 2 * x) * 4, p1 = p0 + w * 4;
      const b = (src[p0] + src[p0 + 4] + src[p1] + src[p1 + 4]) / 4;
      const g = (src[p0 + 1] + src[p0 + 5] + src[p1 + 1] + src[p1 + 5]) / 4;
      const r = (src[p0 + 2] + src[p0 + 6] + src[p1 + 2] + src[p1 + 6]) / 4;
      const j = y * cw + x;
      dst[uo + j] = (128 + (-0.1146 * r - 0.3854 * g + 0.5 * b) * kc + 0.5) | 0;
      dst[vo + j] = (128 + (0.5 * r - 0.4542 * g - 0.0458 * b) * kc + 0.5) | 0;
    }
  }
  return dst;
}

/** 撮った画像(BGRA)のアルファを、グレースケール素材の I420 にする(不透明 = 白、透明 = 黒。色は無し) */
export function alphaToI420(src: Uint8Array, w: number, h: number, out?: Uint8Array): Uint8Array {
  const ySize = w * h, cSize = (w >> 1) * (h >> 1);
  const dst = out ?? new Uint8Array(ySize + 2 * cSize);
  const ky = 219 / 255;
  for (let i = 0, p = 3; i < ySize; i++, p += 4) dst[i] = (16 + src[p] * ky + 0.5) | 0;
  dst.fill(128, ySize, ySize + 2 * cSize);
  return dst;
}

/** グレースケール素材のファイル名: 表示素材の名前の拡張子の前に _alpha を足す(例: lap15.mp4 → lap15_alpha.mp4) */
export function alphaPathOf(path: string): string {
  return /\.mp4$/i.test(path) ? path.replace(/\.mp4$/i, '_alpha.mp4') : path + '_alpha.mp4';
}

/** 速度グラフの動画のファイル名: 走行線の動画の名前の拡張子の前に _グラフ を足す(例: lap15.mp4 → lap15_グラフ.mp4。透過用は lap15_グラフ_alpha.mp4) */
export function graphPathOf(path: string): string {
  return /\.mp4$/i.test(path) ? path.replace(/\.mp4$/i, '_グラフ.mp4') : path + '_グラフ.mp4';
}

/** 書き出しの初期のファイル名(拡張子なし)。ファイル名に使えない文字は _ にする */
export function videoBaseName(logName: string, lapNo: number | null): string {
  const base = logName.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'racing-line';
  return lapNo === null ? base : `${base}_lap${lapNo}`;
}
