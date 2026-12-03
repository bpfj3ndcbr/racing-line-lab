// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { VIDEO, alphaPathOf, alphaToI420, bgraToI420, exportScale, frameCount, graphPathOf, parseVbo, videoBaseName, type TrackLog } from '../src/core';
import { MemoryStore, ReadThroughStore } from '../src/io/storage';
import type { ExportViewState } from '../src/io/videoJob';
import { Session } from '../src/store/session';
import { mountCompareView, type CompareView } from '../src/ui/compareView';
import { FakeMap } from './helpers';

const fx = (n: string) => `fixtures/${n}`;
const cln = readFileSync(fx('cl_autopolis.cln'), 'utf8');
const sci = readFileSync(fx('autopolis.sci'), 'utf8');
const utc = () => parseVbo(readFileSync(fx('20260913140139_UTC.vbo'), 'utf8'), 'u.vbo');
const bigPath = fx('session_20260506_094550_autopolis.vbo');
const big = existsSync(bigPath);

/** 1 画素の BGRA */
const px = (b: number, g: number, r: number, a: number) => new Uint8Array([b, g, r, a, b, g, r, a, b, g, r, a, b, g, r, a]);

describe('動画の書き出しの計算(案件 34)', () => {
  it('コマの数: 0 秒と最後のコマを含む(30fps)', () => {
    expect(frameCount(0)).toBe(1);
    expect(frameCount(1)).toBe(31);
    expect(frameCount(146.5)).toBe(4396);
    expect(frameCount(146.51)).toBe(4396);
    expect(VIDEO).toMatchObject({ width: 480, height: 480, fps: 30, bitrate: 370_000, lineScale: 2, labelScale: 4 });
  });

  it('拡大の割合: 画面の地図の範囲が書き出しの大きさ(480×480)に全部入る方に合わせる', () => {
    expect(exportScale(960, 960)).toBe(0.5);
    expect(exportScale(1000, 800)).toBeCloseTo(0.48, 6);       // 横で決まる(縦は範囲が増える)
    expect(exportScale(600, 1600)).toBeCloseTo(0.3, 6);        // 縦で決まる
    expect(exportScale(1280, 960, 640, 480)).toBe(0.5);        // 大きさを渡せば、ほかの形でも使える
    expect(exportScale(960, 540, 1920, 1080)).toBe(2);
    expect(exportScale(0, 0)).toBe(1);                          // 大きさが測れないときは等倍
  });

  it('表示素材の色(BT.709・テレビレンジ): 黒は 16/128/128、白は 235/128/128、赤は 63/102/240', () => {
    const yuv = (b: number, g: number, r: number) => { const o = bgraToI420(px(b, g, r, 255), 2, 2); return [o[0], o[4], o[5]]; };
    expect(yuv(0, 0, 0)).toEqual([16, 128, 128]);
    expect(yuv(255, 255, 255)).toEqual([235, 128, 128]);
    expect(yuv(0, 0, 255)).toEqual([63, 102, 240]);
    expect(bgraToI420(px(0, 0, 0, 255), 2, 2)).toHaveLength(6);   // Y 4 + U 1 + V 1
  });

  it('グレースケール素材: アルファだけを明るさにする(透明は黒 16、不透明は白 235、色は無し)', () => {
    const g = (a: number) => Array.from(alphaToI420(px(10, 20, 30, a), 2, 2));
    expect(g(0)).toEqual([16, 16, 16, 16, 128, 128]);
    expect(g(255)).toEqual([235, 235, 235, 235, 128, 128]);
    expect(g(128)[0]).toBe(126);
  });

  it('ファイル名: グレースケール素材は _alpha を足す。初期の名前は走行ログの名前 + ラップ番号', () => {
    expect(alphaPathOf('/a/lap15.mp4')).toBe('/a/lap15_alpha.mp4');
    expect(alphaPathOf('/a/lap15.MP4')).toBe('/a/lap15_alpha.mp4');
    expect(alphaPathOf('/a/lap15')).toBe('/a/lap15_alpha.mp4');
    expect(graphPathOf('/a/lap15.mp4')).toBe('/a/lap15_グラフ.mp4');            // 速度グラフの動画。透過用は、さらに _alpha
    expect(alphaPathOf(graphPathOf('/a/lap15.mp4'))).toBe('/a/lap15_グラフ_alpha.mp4');
    expect(graphPathOf('/a/lap15')).toBe('/a/lap15_グラフ.mp4');
    expect(videoBaseName('session_autopolis.vbo', 3)).toBe('session_autopolis_lap3');
    expect(videoBaseName('a/b:c.vbo', null)).toBe('a_b_c');
    expect(videoBaseName('.vbo', 1)).toBe('racing-line_lap1');
  });

  it('書き出し用の窓の保存先: 元の設定を読み、書き込みはメモリだけ(利用者の設定を書き換えない)', () => {
    const base = new MemoryStore();
    base.set('k', '1');
    const s = new ReadThroughStore(base);
    expect(s.get('k')).toBe('1');
    s.set('k', '2'); s.set('n', '3');
    expect(s.get('k')).toBe('2');
    expect(s.get('n')).toBe('3');
    expect(base.get('k')).toBe('1');
    expect(base.get('n')).toBeNull();
  });
});

describe('比較画面の「動画出力」(案件 34)', () => {
  let store: MemoryStore, session: Session, fake: FakeMap;
  beforeEach(() => {
    document.body.innerHTML = '<div id="a"></div><div id="b"></div>';
    store = new MemoryStore();
    session = new Session(store);
    session.registerCircuit('オートポリス', cln, sci);
    session.addLog(utc(), 'u');
    session.toggleAssignment('A', { logId: 'u', lap: 1 });
    fake = new FakeMap();
  });
  const mount = (exportVideo?: (v: ExportViewState, name: string) => void): CompareView => {
    const v = mountCompareView(document.getElementById('a')!, session, { mapFactory: () => fake, onBack: () => {}, exportVideo });
    v.show();
    return v;
  };
  const btn = () => document.querySelector<HTMLButtonElement>('#a #cmp-export')!;
  const click = (sel: string) => document.querySelector<HTMLButtonElement>(`#a ${sel}`)!.click();

  it('デスクトップ版(書き出しの口がある)だけ、時間のスライダーの右に「動画出力」を出す', () => {
    mount();
    expect(btn().hidden).toBe(true);
    document.body.innerHTML = '<div id="a"></div>';
    mount(() => {});
    expect(btn().hidden).toBe(false);
    expect(btn().textContent).toBe('動画出力');
    expect(btn().previousElementSibling?.id).toBe('cmp-seek');
    expect(btn().disabled).toBe(false);
  });

  it('割り当てが無いときと、書き出し中は押せない', () => {
    const v = mount(() => {});
    v.setExportBusy(true);
    expect(btn().disabled).toBe(true);
    v.setExportBusy(false);
    expect(btn().disabled).toBe(false);
    session.toggleAssignment('A', { logId: 'u', lap: 1 });              // 割り当てを外す
    expect(btn().disabled).toBe(true);
  });

  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  const dlgBtn = (kind: 'ok' | 'cancel') => document.querySelector<HTMLButtonElement>(`.modal [data-dialog="${kind}"]`)!;

  it('押すと、再生を止めて「動画に入れるもの」を聞き、決めたら、今の表示の状態と選んだ内容と初期のファイル名を渡す', async () => {
    const got = vi.fn();
    const v = mount(got);
    click('[data-act="carlabel"][data-label="speed"]');
    click('[data-act="mapmode"][data-mode="speed"]');
    click('[data-act="follow"][data-follow="A"]');
    v.engine.play();
    btn().click();
    expect(v.engine.playing).toBe(false);
    expect(got).not.toHaveBeenCalled();                                  // 窓で決めるまで渡さない
    dlgBtn('ok').click();
    await flush();
    expect(got).toHaveBeenCalledTimes(1);
    const [st, name] = got.mock.calls[0] as [ExportViewState, string];
    expect(name).toBe('u_lap1');
    expect(st).toMatchObject({ mapMode: 'speed', labels: 'speed', follow: 'A', hidden: [], off: [], anchor: null, panOffset: null, autoSync: false });
    expect(st.show).toEqual({ track: true, label: true, secBox: true, hud: true, lines: true, graph: true, trackFrame: true, graphFrame: true, bgOpacity: 20 });   // チェックの項目は、初めはすべて入る
    expect(st.graphZoom).toBe(1);
    expect(st.view).toEqual(fake.getView());
  });

  it('「動画に入れるもの」の窓: チェックを外した内容を渡す。取り消すと渡さない。初めはすべてチェックが入る', async () => {
    const got = vi.fn();
    mount(got);
    click('[data-act="carlabel"][data-label="name"]');
    btn().click();
    expect(document.querySelectorAll<HTMLElement>('.video-opts h4').length).toBe(3);   // 見出し: 走行ライン・グラフ・共通
    expect(document.querySelectorAll<HTMLInputElement>('.video-opts input').length).toBe(9);
    const bg = document.querySelector<HTMLInputElement>('.video-opts input[data-key="bgOpacity"]')!;
    expect(bg.value).toBe('20');                                        // 背景の不透明度は初め 20%
    bg.value = '45'; bg.dispatchEvent(new Event('input'));
    expect(document.querySelector('.video-opt-val')!.textContent).toBe('45%');
    expect([...document.querySelectorAll<HTMLInputElement>('.video-opts input[type="checkbox"]')].every((i) => i.checked)).toBe(true);
    const off = document.querySelector<HTMLInputElement>('.video-opts input[data-key="track"]')!;
    off.checked = false; off.dispatchEvent(new Event('change'));
    dlgBtn('ok').click();
    await flush();
    expect((got.mock.calls[0] as [ExportViewState])[0].show).toMatchObject({ track: false, hud: true, graph: true, bgOpacity: 45 });
    btn().click();
    dlgBtn('cancel').click();
    await flush();
    expect(got).toHaveBeenCalledTimes(1);
  });

  it('書き出し用の窓: 選んだものだけが入る(隠すものは html のクラス、速度グラフは左下に小さく、倍率は比較画面と同じ)', () => {
    const v = mount(() => {});
    const st = v.exportState()!;
    const cl = document.documentElement.classList;
    const { v2 } = exportCopy({ ...st, show: { track: false, label: false, secBox: false, hud: false, lines: false, graph: true, trackFrame: true, graphFrame: true, bgOpacity: 35 }, graphZoom: 4 });
    expect(document.documentElement.style.getPropertyValue('--video-bg-alpha')).toBe('0.35');
    expect(['video-hide-track', 'video-hide-label', 'video-hide-secbox', 'video-hide-lines'].every((c) => cl.contains(c))).toBe(true);
    const host = document.querySelector<HTMLElement>('#b #cmp-vgraph')!;
    expect(host.hidden).toBe(false);
    expect(host.querySelector('svg.speed-graph')).not.toBeNull();
    expect(host.classList.contains('zoomed')).toBe(true);               // ×4
    expect(cl.contains('video-frame-track') && cl.contains('video-frame-graph')).toBe(true);   // 枠線
    expect(v2.exportState()!.graphZoom).toBe(1);                        // 右の列のグラフは変えない
    document.body.innerHTML = '<div id="a"></div><div id="b"></div>';
    exportCopy({ ...st, show: { track: true, label: true, secBox: true, hud: true, lines: true, graph: false, trackFrame: false, graphFrame: false, bgOpacity: 0 }, graphZoom: 1 });
    expect(document.documentElement.style.getPropertyValue('--video-bg-alpha')).toBe('0');
    expect(['video-hide-track', 'video-hide-label', 'video-hide-secbox', 'video-hide-lines', 'video-frame-track', 'video-frame-graph'].some((c) => cl.contains(c))).toBe(false);
    expect(document.querySelector<HTMLElement>('#b #cmp-vgraph')!.hidden).toBe(true);
    expect(document.querySelector('#b #cmp-vgraph svg')).toBeNull();
  });

  it('書き出し用の窓: 同じ走行ログ・割り当てから作り直し、表示の状態と地図の位置を合わせる。元の設定は書き換えない', () => {
    const v = mount(() => {});
    click('[data-act="carlabel"][data-label="name"]');
    click('[data-act="mapmode"][data-mode="accel"]');
    click('[data-act="xkind"][data-kind="time"]');
    fake.setView(33.04, 130.97, 17.5);
    const st = v.exportState()!;
    const before = JSON.stringify(['compare.mapMode', 'compare.labels'].map((k) => store.get(k)));

    // 書き出し用の窓と同じ手順: 設定は読むだけ、走行ログは比較画面の窓のものを渡す
    const logs = new Map<string, TrackLog>(session.sets.flatMap((w) => w.logs.map((l) => [l.id, l.log] as [string, TrackLog])));
    const s2 = new Session(new ReadThroughStore(store));
    expect(s2.restoreResume(session.resumeState(), logs)).toBe(1);
    const fake2 = new FakeMap();
    const v2 = mountCompareView(document.getElementById('b')!, s2, { mapFactory: () => fake2, onBack: () => {} });
    v2.show();
    v2.applyExportState({ ...st, labels: 'speed', mapMode: 'line' });
    expect(fake2.getView()).toEqual({ lat: 33.04, lon: 130.97, zoom: 17.5 });
    expect(v2.engine.duration).toBeCloseTo(v.engine.duration, 6);
    expect(v2.exportState()).toMatchObject({ labels: 'speed', mapMode: 'line', xKind: 'time' });
    v2.engine.seek(30);
    expect(fake2.cars).toHaveLength(1);
    expect(fake2.cars[0].label).toMatch(/kph/);                         // ラベル(速度・差)が出る
    expect(fake2.tracks[0].heat).toBeUndefined();                        // ライン表示「走行ライン」(色分けなし)
    expect(JSON.stringify(['compare.mapMode', 'compare.labels'].map((k) => store.get(k)))).toBe(before);
  });

  /** 書き出し用の窓と同じ手順で、2 つ目の比較画面を作り、状態を合わせる */
  const exportCopy = (st: ExportViewState) => {
    const logs = new Map<string, TrackLog>(session.sets.flatMap((w) => w.logs.map((l) => [l.id, l.log] as [string, TrackLog])));
    const s2 = new Session(new ReadThroughStore(store));
    s2.restoreResume(session.resumeState(), logs);
    const fake2 = new FakeMap();
    const v2 = mountCompareView(document.getElementById('b')!, s2, { mapFactory: () => fake2, onBack: () => {} });
    v2.show();
    v2.applyExportState(st);
    return { v2, fake2 };
  };
  /** 2 台(A = 2:26.5、B = 2:22.9) */
  const two = () => {
    session.toggleAssignment('A', { logId: 'u', lap: 1 });       // いったん外す
    session.addLog(parseVbo(readFileSync(bigPath, 'utf8'), 'big.vbo'), 'big');
    session.toggleAssignment('A', { logId: 'big', lap: 2 });
    session.toggleAssignment('B', { logId: 'u', lap: 1 });
  };
  const carsAt = (f: FakeMap) => f.cars.map((c) => `${c.slot}:${c.lat.toFixed(6)},${c.lon.toFixed(6)}`).join(' ');

  it.skipIf(!big)('セクターで揃えた状態(全車一致)は、書き出しでもそのまま: 同じ再生時刻で、車が同じ位置', () => {
    two();
    const v = mount(() => {});
    click('[data-act="xkind"][data-kind="time"]');
    click('[data-act="syncmode"][data-mode="all"]');
    click('[data-act="sector"][data-k="0"]');                    // S1 で全車一致
    const st = v.exportState()!;
    expect(st.off.some(([, o]) => o < 0)).toBe(true);
    expect(st.anchor?.k).toBe(0);
    const { v2, fake2 } = exportCopy(st);
    expect(v2.exportState()!.off).toEqual(st.off);
    expect(v2.engine.duration).toBeCloseTo(v.engine.duration, 6);
    for (const t of [0, 40, 90]) {
      v.engine.seek(t); v2.engine.seek(t);
      expect(carsAt(fake2)).toBe(carsAt(fake));
    }
  });

  it.skipIf(!big)('「自動」がオンなら、書き出しの再生でもセクターを通るたびに合わせ直す。0 秒から最後まで進む', () => {
    two();
    const v = mount(() => {});
    click('[data-act="xkind"][data-kind="time"]');
    click('[data-act="syncmode"][data-mode="all"]');
    click('[data-act="autosync"]');
    const st = v.exportState()!;
    expect(st.autoSync).toBe(true);
    const { v2 } = exportCopy(st);
    expect(v2.engine.t).toBe(0);
    const ks: number[] = [];
    let n = 1;
    while (v2.exportStep(1 / 30)) {
      const k = v2.exportState()!.anchor?.k;
      if (k !== undefined && ks[ks.length - 1] !== k) ks.push(k);
      if (++n > 30 * 400) break;
    }
    expect(ks).toEqual([0, 1, 2, 3, 4, 5, 6]);                   // S1〜S7(autopolis.sci)を通るたびに、そのセクターで全車一致になった
    expect(v2.engine.t).toBeCloseTo(v2.engine.duration, 6);
    expect(n).toBeGreaterThan(30 * 120);                          // 合わせ直しで時刻は前後するが、1 周分(2 分以上)を進む
  });

  it.skipIf(!big)('書き出しでは、左上に車ごとの速度とタイム差(出せるときだけ)を、車の色の文字で出す。画面には出さない', () => {
    two();
    const v = mount(() => {});
    click('[data-act="xkind"][data-kind="time"]');
    v.engine.seek(30);
    expect(document.querySelector('#a #cmp-hud')!.children).toHaveLength(0);     // 画面(比較画面の窓)では作らない
    const { v2, fake2 } = exportCopy(v.exportState()!);
    v2.engine.seek(30);
    const rows = [...document.querySelectorAll<HTMLElement>('#b #cmp-hud .hud-row')];
    expect(rows.map((r) => r.className)).toEqual(['hud-row hud-a', 'hud-row hud-b']);
    expect(rows[0].textContent).toMatch(/^\d+kph$/);                              // 基準の車は速度だけ
    expect(rows[1].textContent).toMatch(/^\d+kph\/[+-]\d+\.\d\ds$/);           // ほかの車は速度とタイム差
    expect(fake2.cars.find((c) => c.slot === 'B')?.label).toBeUndefined();         // ラベル「なし」でも、左上には出す
    click('[data-act="xkind"][data-kind="dist"]');
    const { v2: v3 } = exportCopy(v.exportState()!);
    v3.engine.seek(30);
    expect([...document.querySelectorAll<HTMLElement>('#b #cmp-hud .hud-row')].map((r) => r.textContent).every((t) => /^\d+kph$/.test(t!))).toBe(true);   // 横軸「距離」ではタイム差は出さない
  });

  it('書き出しの再生は、再生速度の設定に関わらず実際の速さ(1/30 秒ずつ)', () => {
    const v = mount(() => {});
    click('[data-act="rate"][data-rate="0.25"]');
    const { v2 } = exportCopy(v.exportState()!);
    expect(v2.exportStep(1 / 30)).toBe(true);
    expect(v2.engine.t).toBeCloseTo(1 / 30, 9);
  });
});
