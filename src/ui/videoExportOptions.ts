import type { ExportShow } from '../io/videoJob';
import { customDialog } from './dialog';

/** 動画に入れる・入れないを選ぶ項目 */
type ShowFlag = Exclude<keyof ExportShow, 'bgOpacity'>;

/** 背景の不透明度の初めの値(%) */
export const DEFAULT_BG_OPACITY = 20;

/** 動画に入れるものの項目(案件 93・94)。窓では、走行ラインの動画とグラフの動画で、見出しをつけて分ける */
export const EXPORT_SECTIONS: { title: string; items: { key: ShowFlag; label: string }[] }[] = [
  { title: '走行ライン', items: [
    { key: 'track', label: '軌跡の線' },
    { key: 'label', label: '引き出しラベル' },
    { key: 'secBox', label: 'セクターの箱' },
    { key: 'hud', label: '左上の速度/タイム差' },
    { key: 'lines', label: '計測ラインとセクターの線' },
    { key: 'trackFrame', label: '枠線を表示する' },
  ] },
  { title: 'グラフ', items: [
    { key: 'graph', label: 'グラフの動画を書き出す' },
    { key: 'graphFrame', label: '枠線を表示する' },
  ] },
];

/** 初めの選び方。チェックの項目は、すべて入れる(案件 95) */
export function defaultExportShow(): ExportShow {
  return { track: true, label: true, secBox: true, hud: true, lines: true, graph: true, trackFrame: true, graphFrame: true, bgOpacity: DEFAULT_BG_OPACITY };
}

/** 「動画出力」を押したときの窓。選んだ内容を返す(取り消し・Esc は null)。選んだ内容は保存しない */
export function askExportShow(init: ExportShow): Promise<ExportShow | null> {
  return customDialog<ExportShow | null>((box, close) => {
    const h = document.createElement('h3');
    h.textContent = '動画に入れるもの';
    const body = document.createElement('div');
    body.className = 'modal-body video-opts';
    const cur: ExportShow = { ...init };
    for (const sec of EXPORT_SECTIONS) {
      const h4 = document.createElement('h4');
      h4.textContent = sec.title;
      body.append(h4);
      for (const it of sec.items) {
        const lab = document.createElement('label');
        lab.className = 'video-opt';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = cur[it.key];
        cb.dataset.key = it.key;
        cb.addEventListener('change', () => { cur[it.key] = cb.checked; });
        lab.append(cb, ` ${it.label}`);
        body.append(lab);
      }
    }
    // 背景(黒)の不透明度。走行ラインとグラフの両方の動画に使う
    const h4 = document.createElement('h4');
    h4.textContent = '共通';
    const bg = document.createElement('label');
    bg.className = 'video-opt';
    const range = document.createElement('input');
    range.type = 'range'; range.className = 'slider'; range.min = '0'; range.max = '100'; range.step = '5';
    range.value = String(cur.bgOpacity); range.dataset.key = 'bgOpacity';
    const val = document.createElement('span');
    val.className = 'video-opt-val';
    const showVal = () => { val.textContent = `${cur.bgOpacity}%`; range.setAttribute('aria-valuetext', val.textContent); };
    range.addEventListener('input', () => { cur.bgOpacity = Number(range.value); showVal(); });
    showVal();
    bg.append('背景の不透明度 ', range, val);
    body.append(h4, bg);
    const ok = document.createElement('button');
    ok.type = 'button'; ok.className = 'btn pri'; ok.dataset.dialog = 'ok'; ok.textContent = '書き出す';
    ok.addEventListener('click', () => close({ ...cur }));
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn'; cancel.dataset.dialog = 'cancel'; cancel.textContent = '取り消し';
    cancel.addEventListener('click', () => close(null));
    const row = document.createElement('div');
    row.className = 'modal-actions';
    row.append(cancel, ok);
    box.append(h, body, row);
    return ok;
  }, null);
}
