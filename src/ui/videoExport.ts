import type { TrackLog } from '../core';
import type { NativeBridge } from '../io/storage';
import type { ExportViewState, VideoJob } from '../io/videoJob';
import type { Session } from '../store/session';
import { customDialog } from './dialog';

/**
 * 動画の書き出し(案件 34。デスクトップ版だけ)。
 * - 比較画面の窓: 今の走行ログ・割り当て・表示の状態を依頼にまとめて、メインに渡す(startVideoExport)。保存先はメインが聞く
 * - 書き出し用の窓(画面に出さない)の処理は videoExportRun.ts
 */

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** 比較セットに入っている走行ログ(同じものは 1 つだけ) */
function logsOf(session: Session): [string, TrackLog][] {
  const m = new Map<string, TrackLog>();
  for (const w of session.sets) for (const l of w.logs) if (!m.has(l.id)) m.set(l.id, l.log);
  return [...m];
}

/** 比較画面の窓から: 書き出しを頼み、進み具合を出し、終わったら下の通知で知らせる */
export async function startVideoExport(
  native: NativeBridge, session: Session, view: ExportViewState, fileName: string, setBusy: (busy: boolean) => void,
): Promise<void> {
  if (!native.exportVideo) return;
  const job: VideoJob = { fileName, state: session.resumeState(), logs: logsOf(session), view };
  setBusy(true);
  let started = false, finished = false;
  let dlg: { close: () => void; bar: HTMLProgressElement; text: HTMLElement; cancel: HTMLButtonElement } | null = null;
  const cancel = () => {
    native.exportCancel?.();
    if (dlg) { dlg.text.textContent = '取り消しています…'; dlg.cancel.disabled = true; }
  };
  const openDialog = () => {
    void customDialog<void>((box, close) => {
      box.classList.add('video-progress');
      const h = document.createElement('h3');
      h.textContent = '動画を書き出しています';
      const text = document.createElement('p');
      text.className = 'video-progress-text';
      text.textContent = '準備しています…';
      const bar = document.createElement('progress');
      bar.className = 'video-progress-bar';
      bar.max = 1; bar.value = 0;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn'; btn.dataset.dialog = 'cancel';
      btn.textContent = '取り消し';
      btn.addEventListener('click', cancel);
      const row = document.createElement('div');
      row.className = 'modal-actions';
      row.append(btn);
      box.append(h, text, bar, row);
      dlg = { close: () => close(), bar, text, cancel: btn };
      return btn;
    }, undefined).then(() => { if (!finished) cancel(); });   // Esc で閉じたときも取り消す
  };
  const stop = native.onExportProgress?.((done, total) => {
    if (!started) { started = true; openDialog(); }
    if (dlg && total > 0 && !dlg.cancel.disabled) {      // total = 0 は、保存先が決まって準備を始めたところ
      dlg.bar.max = total; dlg.bar.value = done;
      dlg.text.textContent = `${done} / ${total} コマ(${Math.floor((done / Math.max(1, total)) * 100)}%)`;
    }
  });
  try {
    const r = await native.exportVideo(job);
    finished = true;
    if (r.ok) session.say(`動画を書き出しました(${[r.path, r.alphaPath, r.graphPath, r.graphAlphaPath].filter((p): p is string => !!p).map(baseName).join('・')})。`);
    else if (r.canceled) { if (started) session.say('動画の書き出しを取り消しました。'); }
    else session.say(`動画を書き出せませんでした${r.error ? `(${r.error})` : ''}。`, true);
  } catch (e) {
    finished = true;
    session.say(`動画を書き出せませんでした(${String(e instanceof Error ? e.message : e)})。`, true);
  } finally {
    stop?.();
    (dlg as { close: () => void } | null)?.close();
    setBusy(false);
  }
}
