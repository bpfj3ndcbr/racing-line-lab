import type { ExportShow } from '../io/videoJob';
import { customDialog } from './dialog';

/** 動画に入れるものの項目(案件 93・94)。窓では、走行ラインの動画とグラフの動画で、見出しをつけて分ける */
export const EXPORT_SECTIONS: { title: string; items: { key: keyof ExportShow; label: string }[] }[] = [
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

/** 初めの選び方。左上の速度/タイム差は、ラベルが「速度・差」のときは同じものが線に出るので、初めは外す */
export function defaultExportShow(labels: string): ExportShow {
  return { track: true, label: true, secBox: true, hud: labels !== 'speed', lines: true, graph: true, trackFrame: false, graphFrame: false };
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
