import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

/**
 * 動画の書き出し(案件 34): コマ(I420)を H.264 に符号化して、mp4 にまとめる。
 * 符号化はブラウザの WebCodecs(VideoEncoder)、mp4 へのまとめは mp4-muxer。デスクトップ版の書き出し用の窓で使う
 */
export interface Mp4Options { width: number; height: number; fps: number; bitrate: number; keyEvery: number }

/** H.264 High の Level 4.0(1920×1080・30fps まで入る。書き出しは 640×480) */
const CODEC = 'avc1.640028';
/** 符号化を待つコマがこれより多いときは、減るまで待つ(メモリを使いすぎないため) */
const QUEUE_MAX = 8;

const COLOR_SPACE: VideoColorSpaceInit = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };

export class Mp4Writer {
  private muxer: Muxer<ArrayBufferTarget>;
  private encoder: VideoEncoder;
  private failed: Error | null = null;
  private n = 0;

  constructor(private o: Mp4Options) {
    this.muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'avc', width: o.width, height: o.height, frameRate: o.fps },
      fastStart: 'in-memory',
    });
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => this.muxer.addVideoChunk(chunk, meta),
      error: (e) => { this.failed = e instanceof Error ? e : new Error(String(e)); },
    });
    this.encoder.configure({
      codec: CODEC, width: o.width, height: o.height, bitrate: o.bitrate, bitrateMode: 'constant',
      framerate: o.fps, latencyMode: 'quality', avc: { format: 'avc' },
    });
  }

  /** この形の H.264 を、この環境で作れるか */
  static async supported(o: Mp4Options): Promise<boolean> {
    if (typeof VideoEncoder === 'undefined') return false;
    try {
      const r = await VideoEncoder.isConfigSupported({ codec: CODEC, width: o.width, height: o.height, bitrate: o.bitrate, framerate: o.fps });
      return !!r.supported;
    } catch { return false; }
  }

  /** 1 コマ足す(I420。大きさは width×height) */
  async add(i420: Uint8Array): Promise<void> {
    if (this.failed) throw this.failed;
    while (this.encoder.encodeQueueSize > QUEUE_MAX) await new Promise<void>((r) => setTimeout(r, 1));
    const us = 1e6 / this.o.fps;
    const frame = new VideoFrame(i420, {
      format: 'I420', codedWidth: this.o.width, codedHeight: this.o.height,
      timestamp: Math.round(this.n * us), duration: Math.round(us), colorSpace: COLOR_SPACE,
    });
    try { this.encoder.encode(frame, { keyFrame: this.n % this.o.keyEvery === 0 }); }
    finally { frame.close(); }
    this.n++;
  }

  /** 符号化を終えて、mp4 の中身を返す */
  async finish(): Promise<Uint8Array> {
    await this.encoder.flush();
    if (this.failed) throw this.failed;
    this.encoder.close();
    this.muxer.finalize();
    return new Uint8Array(this.muxer.target.buffer);
  }

  /** 途中でやめる(取り消し・失敗) */
  abort(): void {
    try { if (this.encoder.state !== 'closed') this.encoder.close(); } catch { /* 閉じられなくても、捨てるだけ */ }
  }
}
