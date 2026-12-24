'use strict';
const { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { FileStore } = require('./fileStore.cjs');
const { TileCache, serveTile, prefetchTiles } = require('./tileCache.cjs');

// 開発時: `npm run dev` で起動した Vite のアドレスを ELECTRON_DEV_URL に入れると、そこを開く
// 保存先はアプリ名に左右されないよう固定する(開発時と配布版で同じ場所になる)
const APP_NAME = 'racing-line-lab';
app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));

const DEV_URL = process.env.ELECTRON_DEV_URL || '';
let store;
let tiles;

// 地図の保存(案件 2): 地図の画像は rll-tile://tile/{z}/{x}/{y}.jpg で受け取り、保存範囲の中なら保存する。
// 独自の通り道は、app の準備ができる前に登録する
protocol.registerSchemesAsPrivileged([{ scheme: 'rll-tile', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
/** 地理院から取る(15 秒で諦める) */
const fetchUpstream = (url) => net.fetch(url, { signal: AbortSignal.timeout(15000) });
/** 新しい版の確認(案件 52)で見る、GitHub のタグの一覧 */
const UPDATE_TAGS_URL = 'https://api.github.com/repos/bpfj3ndcbr/racing-line-lab/tags?per_page=100';
let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 600,
    title: 'Racing Line Lab',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // 外部リンク(地図の出典など)は既定のブラウザで開く。アプリの中では開かない
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:') && !(DEV_URL && url.startsWith(DEV_URL))) { e.preventDefault(); if (/^https?:/.test(url)) void shell.openExternal(url); }
  });
  if (DEV_URL) void win.loadURL(DEV_URL);
  else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; exportRun?.done({ ok: false, canceled: true }); });
}

// 動画の書き出し(案件 34): 比較画面から依頼を受け、保存先を聞いてから、画面に出さない書き出し用の窓を開く。
// 書き出し用の窓は、同じアプリを ?video-export で開き、比較画面を作り直して 1 コマずつ撮り、走行線の mp4(色・透過用の 2 本)と、あれば速度グラフの mp4(同じく 2 本)を作って返す。
// 窓の幅は動画の 2 倍で、左半分に走行線、右半分に速度グラフを描き、それぞれを撮る
/** 書き出しの大きさ(src/core/videoExport.ts の VIDEO と同じ) */
const VIDEO_W = 480, VIDEO_H = 480;
/** 書き出し用の窓から、この時間(ms)便りが無ければ、止まったとみなして打ち切る(画面が待ったままにならないように) */
const EXPORT_STALL_MS = 60 * 1000;
/** 書き出し中のもの(同時に 1 つだけ) */
let exportRun = null;
/** グレースケール素材のファイル名(src/core/videoExport.ts の alphaPathOf と同じ) */
const alphaPathOf = (p) => (/\.mp4$/i.test(p) ? p.replace(/\.mp4$/i, '_alpha.mp4') : p + '_alpha.mp4');
/** 速度グラフの動画のファイル名(src/core/videoExport.ts の graphPathOf と同じ) */
const graphPathOf = (p) => (/\.mp4$/i.test(p) ? p.replace(/\.mp4$/i, '_グラフ.mp4') : p + '_グラフ.mp4');
/** 書き出し用の窓からの呼び出しか(そうなら、便りがあったと記録する) */
const fromExport = (e) => {
  const ok = !!exportRun && !exportRun.win.isDestroyed() && e.sender === exportRun.win.webContents;
  if (ok) exportRun.beat = Date.now();
  return ok;
};

async function startExport(job) {
  if (exportRun) return { ok: false, error: '書き出し中です' };
  if (!job || typeof job !== 'object' || typeof job.fileName !== 'string') return { ok: false, error: '依頼の形が違います' };
  const name = path.basename(job.fileName).replace(/\.mp4$/i, '') + '.mp4';
  const r = await dialog.showSaveDialog(win ?? undefined, {
    defaultPath: path.join(app.getPath('downloads'), name),
    filters: [{ name: 'MP4 動画', extensions: ['mp4'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  const filePath = /\.mp4$/i.test(r.filePath) ? r.filePath : r.filePath + '.mp4';
  return new Promise((resolve) => {
    const ew = new BrowserWindow({
      width: VIDEO_W * 2, height: VIDEO_H, useContentSize: true, show: false, frame: false,
      transparent: true, backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        offscreen: true, backgroundThrottling: false,
      },
    });
    const watch = setInterval(() => {
      if (exportRun?.win === ew && Date.now() - exportRun.beat > EXPORT_STALL_MS) exportRun.done({ ok: false, error: '書き出しが途中で止まりました' });
    }, 5000);
    exportRun = {
      job, win: ew, filePath, cancel: false, beat: Date.now(),
      done(v) {
        if (exportRun?.win !== ew) return;
        clearInterval(watch);
        exportRun = null;
        if (!ew.isDestroyed()) ew.destroy();
        resolve(v);
      },
    };
    ew.webContents.setFrameRate(60);
    ew.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    ew.webContents.on('will-navigate', (e) => e.preventDefault());
    ew.webContents.on('render-process-gone', () => exportRun?.done({ ok: false, error: '書き出し用の画面が止まりました' }));
    ew.on('closed', () => exportRun?.done({ ok: false, error: '書き出し用の画面が閉じられました' }));
    win?.webContents.send('export:progress', 0, 0);            // 保存先が決まった: 準備中の表示を出す
    if (DEV_URL) void ew.loadURL(DEV_URL + (DEV_URL.includes('?') ? '&' : '?') + 'video-export=1');
    else void ew.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { 'video-export': '1' } });
  });
}

app.whenReady().then(() => {
  const settingsFile = path.join(app.getPath('userData'), 'settings.json');
  store = new FileStore(settingsFile);

  ipcMain.on('storage:get', (e, key) => { e.returnValue = typeof key === 'string' ? store.get(key) : null; });
  ipcMain.on('storage:clear', (e) => { store.clear(); e.returnValue = true; });
  ipcMain.on('storage:set', (_e, key, value) => { if (typeof key === 'string' && typeof value === 'string') store.set(key, value); });

  ipcMain.handle('file:save-text', async (_e, fileName, text) => {
    if (typeof fileName !== 'string' || typeof text !== 'string') return { ok: false };
    const safe = path.basename(fileName);
    const r = await dialog.showSaveDialog(win ?? undefined, { defaultPath: path.join(app.getPath('downloads'), safe) });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { fs.writeFileSync(r.filePath, text, 'utf8'); return { ok: true, path: r.filePath }; }
    catch (err) { return { ok: false, error: String(err && err.message || err) }; }
  });

  // 前回の走行ログの自動読み込み: .vbo / .gpx だけ、大きすぎないものだけを読む
  ipcMain.handle('file:read-text', async (_e, p) => {
    try {
      if (typeof p !== 'string' || !/\.(vbo|gpx)$/i.test(p) || !path.isAbsolute(p)) return null;
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > 500 * 1024 * 1024) return null;
      return fs.readFileSync(p, 'utf8');
    } catch { return null; }
  });

  // 動画の書き出し(案件 34)。比較画面の窓から
  ipcMain.handle('export:start', (e, job) => (win && e.sender === win.webContents ? startExport(job) : { ok: false }));
  ipcMain.on('export:cancel', (e) => { if (exportRun && win && e.sender === win.webContents) exportRun.cancel = true; });
  // 書き出し用の窓から
  ipcMain.handle('export:job', (e) => (fromExport(e) ? exportRun.job : null));
  ipcMain.handle('export:capture', async (e, part) => {
    if (!fromExport(e)) return null;
    let img = await e.sender.capturePage({ x: part === 'graph' ? VIDEO_W : 0, y: 0, width: VIDEO_W, height: VIDEO_H });
    const s = img.getSize();
    if (s.width !== VIDEO_W || s.height !== VIDEO_H) img = img.resize({ width: VIDEO_W, height: VIDEO_H, quality: 'best' });
    const z = img.getSize();
    return { width: z.width, height: z.height, data: img.toBitmap() };
  });
  ipcMain.handle('export:progress', (e, done, total) => {
    if (!fromExport(e)) return true;
    if (Number.isFinite(done) && Number.isFinite(total)) win?.webContents.send('export:progress', done, total);
    return exportRun.cancel;
  });
  ipcMain.handle('export:finish', (e, r) => {
    if (!fromExport(e)) return false;
    const run = exportRun;
    if (!r || r.ok !== true) { run.done({ ok: false, canceled: !!(r && r.canceled), error: r && typeof r.error === 'string' ? r.error : undefined }); return true; }
    if (!(r.color instanceof Uint8Array) || !(r.alpha instanceof Uint8Array)) { run.done({ ok: false, error: '動画の中身がありません' }); return true; }
    const alphaPath = alphaPathOf(run.filePath);
    const g = r.graph && r.graph.color instanceof Uint8Array && r.graph.alpha instanceof Uint8Array ? r.graph : null;
    const graphPath = g ? graphPathOf(run.filePath) : undefined;
    const graphAlphaPath = graphPath ? alphaPathOf(graphPath) : undefined;
    try {
      fs.writeFileSync(run.filePath, r.color);
      fs.writeFileSync(alphaPath, r.alpha);
      if (g && graphPath && graphAlphaPath) { fs.writeFileSync(graphPath, g.color); fs.writeFileSync(graphAlphaPath, g.alpha); }
      run.done({ ok: true, path: run.filePath, alphaPath, graphPath, graphAlphaPath });
    } catch (err) { run.done({ ok: false, error: String(err && err.message || err) }); }
    return true;
  });

  // 地図の保存(案件 2)。保存先はユーザーデータ内の tiles フォルダ
  tiles = new TileCache(path.join(app.getPath('userData'), 'tiles'));
  protocol.handle('rll-tile', async (req) => {
    const r = await serveTile(tiles, fetchUpstream, req.url);
    return new Response(r.body, { status: r.status, headers: r.body ? { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } : {} });
  });
  ipcMain.handle('tiles:set-areas', (_e, areas) => { tiles.setAreas(areas); return true; });
  ipcMain.handle('tiles:list', () => tiles.list());
  ipcMain.handle('tiles:remove', (_e, list) => tiles.remove(list));
  ipcMain.handle('tiles:clear', () => { tiles.clear(); return true; });
  ipcMain.handle('tiles:prefetch', (_e, list) => prefetchTiles(tiles, fetchUpstream, list));

  // 新しい版の確認(案件 52): 設定の「更新を確認する」を押したときだけ、GitHub のタグの名前の一覧を取る(10 秒で諦める)。
  // 比べるのは画面側。送るのは通信に必要な情報だけで、走行ログや設定は送らない
  ipcMain.handle('update:check', async () => {
    try {
      const r = await net.fetch(UPDATE_TAGS_URL, { signal: AbortSignal.timeout(10000), headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) return { ok: false };
      const list = await r.json();
      if (!Array.isArray(list)) return { ok: false };
      return { ok: true, tags: list.map((x) => x && x.name).filter((n) => typeof n === 'string').slice(0, 100) };
    } catch { return { ok: false }; }
  });

  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => { store?.flush(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
