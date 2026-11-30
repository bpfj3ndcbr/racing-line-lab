import { VIDEO, alphaToI420, bgraToI420, exportScale, frameCount } from '../core';
import { Mp4Writer } from '../io/mp4Writer';
import { ReadThroughStore, createStore, type NativeBridge } from '../io/storage';
import { Session } from '../store/session';
import { mountCompareView } from './compareView';
import { ThemeController } from './theme';
import { overlayMapFactory } from './trackMap';

/**
 * 動画の書き出し(案件 34)の、書き出し用の窓(デスクトップ版のメインが開く、画面に出さない窓)の処理。
 * 依頼から比較画面を作り直し、地図の上の表示だけを背景なしで 1 コマずつ撮って、表示素材とグレースケール素材の mp4 を作る(速度グラフを入れるときは、グラフの分も別に作る)。
 * mp4 を作る部品(mp4-muxer)は、この窓でだけ読み込む
 */

/**
 * 画面の更新を n 回待つ(地図の線・車の位置が描かれてから撮るため)。
 * 画面の更新が来ないときに止まらないよう、1 回あたり 200ms で先へ進む
 */
const frames = async (n: number) => {
  for (let k = 0; k < n; k++) {
    await new Promise<void>((res) => {
      const t = window.setTimeout(res, 200);
      requestAnimationFrame(() => { clearTimeout(t); res(); });
    });
  }
};

/** 書き出し用の窓: 依頼を受け取り、比較画面を作り直して書き出す */
export async function runVideoExport(root: HTMLElement, native: NativeBridge): Promise<void> {
  const finish = native.exportFinish!;
  const job = await native.exportJob?.();
  if (!job) { await finish({ ok: false, error: '依頼がありません' }); return; }
  const W = VIDEO.width, H = VIDEO.height;
  const opts = { width: W, height: H, fps: VIDEO.fps, bitrate: VIDEO.bitrate, keyEvery: VIDEO.keyEvery };
  const writers: Mp4Writer[] = [];
  try {
    if (!(await Mp4Writer.supported(opts))) throw new Error('この環境では H.264 の動画を作れません');
    // 画面の地図の範囲が 640×480 に収まる拡大率(左右は 480×480 に切り落とす)よう、窓全体を拡大・縮小して描く(セクターの箱なども同じ割合)。
    // 線とラベルの文字は、小さくなりすぎないよう、さらに VIDEO.lineScale・labelScale 倍にする
    document.documentElement.classList.add('video-export');
    document.documentElement.style.setProperty('--video-line-scale', String(VIDEO.lineScale));     // 引き出し線(CSS で描く線)
    document.documentElement.style.setProperty('--video-label-scale', String(VIDEO.labelScale));
    document.documentElement.style.setProperty('--video-hud-scale', String(VIDEO.hudScale));
    document.documentElement.style.setProperty('--video-car-scale', String(VIDEO.carScale));
    const zoom = exportScale(job.view.mapW, job.view.mapH, VIDEO.zoomBasisW, VIDEO.zoomBasisH);   // 拡大率は 640×480 に収めるときのまま。480×480 の枠は、左右が切れる
    document.documentElement.style.setProperty('--video-zoom', String(zoom));     // 左下のグラフの、ページの拡大を打ち消す分
    native.exportSetZoom?.(zoom);
    const store = new ReadThroughStore(createStore());          // 設定は読むだけ(書き出しのための変更は、利用者の設定に書かない)
    const theme = new ThemeController(store);
    const session = new Session(store);
    session.restoreResume(job.state, new Map(job.logs));
    const view = mountCompareView(root, session, { mapFactory: overlayMapFactory(VIDEO.lineScale), theme, onBack: () => { /* 使わない */ } });
    view.show();
    await frames(2);
    view.applyExportState(job.view);
    await frames(2);

    // 再生と同じに、0 秒から 1/30 秒ずつ進める(セクター通過の「自動」の合わせで時刻が戻ることもあるので、コマの数は進めながら決まる)
    const estimate = frameCount(view.engine.duration, VIDEO.fps);
    const limit = estimate * 4;                                 // 時刻が戻り続けるときの止め
    const withGraph = job.view.show.graph;
    const color = new Mp4Writer(opts), alpha = new Mp4Writer(opts);
    const gColor = withGraph ? new Mp4Writer(opts) : null, gAlpha = withGraph ? new Mp4Writer(opts) : null;
    writers.push(color, alpha);
    if (gColor && gAlpha) writers.push(gColor, gAlpha);
    let yc: Uint8Array | undefined, ya: Uint8Array | undefined, yg: Uint8Array | undefined, yga: Uint8Array | undefined;
    let n = 0;
    for (let i = 0; i < limit; i++) {
      if (i > 0 && !view.exportStep(1 / VIDEO.fps)) break;
      n = i + 1;
      await frames(2);
      const shot = await native.exportCapture!('track');
      if (!shot || shot.width !== W || shot.height !== H) throw new Error(`画面を撮れませんでした(${shot ? `${shot.width}×${shot.height}` : '空'})`);
      yc = bgraToI420(shot.data, W, H, yc);
      ya = alphaToI420(shot.data, W, H, ya);
      await color.add(yc);
      await alpha.add(ya);
      if (gColor && gAlpha) {
        const gs = await native.exportCapture!('graph');
        if (!gs || gs.width !== W || gs.height !== H) throw new Error(`グラフの画面を撮れませんでした(${gs ? `${gs.width}×${gs.height}` : '空'})`);
        yg = bgraToI420(gs.data, W, H, yg);
        yga = alphaToI420(gs.data, W, H, yga);
        await gColor.add(yg);
        await gAlpha.add(yga);
      }
      if (i % 5 === 0 && await native.exportProgress!(i + 1, Math.max(estimate, i + 1))) {
        writers.forEach((w) => w.abort());
        await finish({ ok: false, canceled: true });
        return;
      }
    }
    await native.exportProgress!(n, n);
    const [c, a] = await Promise.all([color.finish(), alpha.finish()]);
    const g = gColor && gAlpha ? await Promise.all([gColor.finish(), gAlpha.finish()]) : null;
    await finish({ ok: true, color: c, alpha: a, graph: g ? { color: g[0], alpha: g[1] } : undefined });
  } catch (e) {
    writers.forEach((w) => w.abort());
    await finish({ ok: false, error: String(e instanceof Error ? e.message : e) });
  }
}
