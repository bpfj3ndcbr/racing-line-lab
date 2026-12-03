import type { Slot, TrackLog } from '../core';
import type { FollowV, LabelV, MapModeV, SyncV } from '../store/prefs';
import type { XKind } from '../ui/speedGraph';

/**
 * 動画の書き出し(案件 34)で、比較画面から書き出し用の窓へ渡す、表示の状態。
 * 書き出し用の窓は、同じ走行ログ・割り当てで比較画面を作り直し、この状態に合わせてから 1 コマずつ撮る
 */
/** 動画に入れるもの(案件 93。「動画出力」の窓で選ぶ) */
export interface ExportShow {
  track: boolean;   // 走行ライン
  label: boolean;   // 引き出しラベル
  secBox: boolean;  // セクターの箱
  hud: boolean;     // 左上の速度/タイム差
  lines: boolean;   // 計測ラインとセクターの線
  graph: boolean;   // 速度グラフの動画
  trackFrame: boolean;  // 走行ラインの動画の枠線
  graphFrame: boolean;  // グラフの動画の枠線
  bgOpacity: number;    // 背景(黒)の不透明度(%。0 は透明。案件 95)。両方の動画に使う
}

export interface ExportViewState {
  show: ExportShow;
  /** 速度グラフの倍率(比較画面で選んでいるもの) */
  graphZoom: number;
  mapMode: MapModeV;
  labels: LabelV;
  follow: FollowV;
  xKind: XKind;
  sync: SyncV;
  /** 地図で非表示にしている車 */
  hidden: Slot[];
  /** セクターで揃えたときの、車ごとの時間のずれ(秒)と、全車一致の基準 */
  off: [Slot, number][];
  anchor: { k: number; t: [Slot, number][]; d: [Slot, number][] } | null;
  activeSector: number | null;
  /** セクター通過時の自動合わせ(「自動」) */
  autoSync: boolean;
  /** 追従中に地図を手で動かした分 */
  panOffset: { lat: number; lon: number } | null;
  /** 画面の地図の中心と拡大率、地図の大きさ(CSS の px) */
  view: { lat: number; lon: number; zoom: number };
  mapW: number;
  mapH: number;
}

/** 書き出しの依頼(比較画面 → メイン → 書き出し用の窓) */
export interface VideoJob {
  /** 保存ダイアログの初期のファイル名(拡張子なし) */
  fileName: string;
  /** 比較セット・割り当て・設定(Session.resumeState の形) */
  state: unknown;
  /** 走行ログ(id → 中身) */
  logs: [string, TrackLog][];
  view: ExportViewState;
}

export type VideoResult =
  | { ok: true; path: string; alphaPath: string; graphPath?: string; graphAlphaPath?: string }
  | { ok: false; canceled?: boolean; error?: string };
