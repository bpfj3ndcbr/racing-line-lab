import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { MapCar, MapFactory, MapGuide, MapLine, MapTrack, TrackMap } from './mapTypes';
import type { Slot } from '../core';
import { labelOffset } from './labelDir';
import { attachSinglePointer } from './mapPointer';

/** 国土地理院「シームレス空中写真」。実画像は Z18 まで。Z19〜20 は Z18 を拡大して表示する(デジタルズーム)。 */
const GSI_PHOTO = 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg';
const GSI_ATTRIBUTION = '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>(シームレス空中写真)';

/**
 * 走行ラインの太さ。地図を縮小すると、コースがぎっしり見えるので、線も細くして
 * コースを埋め尽くさないようにする。基準の拡大率(Z19)で 4px、それより拡大しても 4px のまま、
 * 縮小すると 1段階ごとに半分(実際の道幅に比例)になり、1px より細くはしない。
 */
export const LINE_WIDTH = 4;
export const HEAT_WIDTH = 4;
export const WIDTH_REF_ZOOM = 19;
export const MIN_LINE_WIDTH = 1;

export function lineWidth(zoom: number, base: number, min = MIN_LINE_WIDTH): number {
  return Math.max(min, Math.min(Math.max(base, min), base * 2 ** (zoom - WIDTH_REF_ZOOM)));
}

/**
 * 地図に引く線の色(Leaflet の線は CSS で色を変えられないため、ここでまとめる)。
 * 航空写真の上で読めるよう、ライト / ダークのテーマでは変えない
 */
const COLOR = {
  /** 選んでいる線・引いている途中の線 */
  selected: '#00e5ff',
  /** 計測ライン */
  control: '#ffd23f',
  /** セクター */
  sector: '#ffffff',
  /** 補正前の線(破線) */
  before: '#d0d0d0',
  /** 線の下に敷く影 */
  shadow: '#000',
  /** 保存範囲の枠 */
  area: '#ffd400',
  /** 保存範囲の方眼 */
  grid: '#ffffff',
} as const;

const CAR_SIZE = 16;
const carIcon = (slot: Slot) => L.divIcon({
  className: `car car-${slot.toLowerCase()}`,
  html: '<svg class="car-tri" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><polygon points="8,1 15,15 1,15"/></svg>',
  iconSize: [CAR_SIZE, CAR_SIZE],
  iconAnchor: [CAR_SIZE / 2, CAR_SIZE / 2],
});

/**
 * 地図の中心を、画面上で (dx, dy) 画素ずらす必要があるか。Leaflet の panTo は、ずれを整数に切り捨ててから動かす
 * (1 画素未満は動かない)ので、切り捨てて 0 なら動かさなくても見た目は同じ
 */
export function panNeeded(dx: number, dy: number): boolean {
  return Math.trunc(dx) !== 0 || Math.trunc(dy) !== 0;
}

/** 引き出し線と文字。向きは進行方向で変わるので、線と文字の位置は setCars のたびに DOM で更新する */
const labelIcon2 = (slot: Slot) => L.divIcon({
  className: `car-lbl car-lbl-${slot.toLowerCase()}`,
  html: '<svg class="lbl-line" style="left:-100px;top:-100px" width="200" height="200" viewBox="-100 -100 200 200" aria-hidden="true"><line x1="0" y1="0" x2="0" y2="0"/></svg><span class="lbl-txt"></span>',
  iconSize: [0, 0],
});

/**
 * 地図の画像の取得先。デスクトップ版で窓口に tileUrl があればそれ(メイン側が保存範囲の中を保存して返す。案件 2)、
 * 無ければ地理院(Web 版は service worker が保存する。案件 31)
 */
export function tileUrlTemplate(native: { tileUrl?: string } | undefined = window.rllNative): string {
  return native?.tileUrl ?? GSI_PHOTO;
}

export const createLeafletMap: MapFactory = (el) => makeLeafletMap(el, true, 1);
/**
 * 動画の書き出し用(案件 34): 地図の画像(背景)を読まない地図。走行ラインなど、上に描くものだけを出す。
 * 線の太さは lineScale 倍にする
 */
export const overlayMapFactory = (lineScale: number): MapFactory => (el) => makeLeafletMap(el, false, lineScale);

function makeLeafletMap(el: HTMLElement, withTiles: boolean, lineScale: number): TrackMap {
  // keyboard:false … 矢印キー・+/- で地図が動かないようにする(キーは再生の操作に使う)
  const map = L.map(el, { preferCanvas: true, minZoom: 10, maxZoom: 20, zoomControl: false, keyboard: false });
  // 少しずれただけでは地図を動かさない(タップのつもりで指がずれたときに、追従が「固定」に戻らないように。案件 43)。
  // Leaflet は縦と横の移動量の和で判定する。タップ(10px 以内)の範囲で動いても、ドラッグにならない値にする
  const drag = (map.dragging as unknown as { _draggable?: { options: L.DraggableOptions } })._draggable;
  if (drag) drag.options.clickTolerance = 15;
  L.control.zoom({ position: 'bottomleft', zoomInTitle: '拡大', zoomOutTitle: '縮小' }).addTo(map);
  map.setView([33.0385, 130.9735], 15);
  if (withTiles) L.tileLayer(tileUrlTemplate(), { maxNativeZoom: 18, maxZoom: 20, attribution: GSI_ATTRIBUTION }).addTo(map);

  const trackLayer = L.layerGroup().addTo(map);
  const guideLayer = L.layerGroup().addTo(map);
  const lineLayer = L.layerGroup().addTo(map);
  const cars = new Map<Slot, L.Marker>();
  const labels = new Map<Slot, L.Marker>();
  /** 利用者のドラッグの途中(慣性で動き終わるまで)。案件 77 */
  let dragging = false;
  let bounds: L.LatLngBounds | null = null;
  let lineBounds: L.LatLngBounds | null = null;
  let widthLayers: { layer: L.Polyline; base: number; min?: number }[] = [];
  const applyWidths = () => { const z = map.getZoom(); for (const t of widthLayers) t.layer.setStyle({ weight: lineWidth(z, t.base, t.min) * lineScale }); };
  map.on('zoom', applyWidths);
  map.on('zoomend', applyWidths);

  const labelIcon = (text: string, cls: string) =>
    L.divIcon({ className: `map-label ${cls}`, html: `<span>${text}</span>`, iconSize: [0, 0] });

  // マウス・指でなぞる操作(案件 29)。位置補正でラインを動かす・ラインを引く、のどちらかで使う
  const toLatLng = (e: PointerEvent) => map.mouseEventToLatLng(e as unknown as MouseEvent);

  // 位置補正: ドラッグでラインを動かす(地図は動かさない)
  let editCb: ((dLat: number, dLon: number) => void) | null = null;
  let lastPos: L.LatLng | null = null;

  // ラインを引く(ドラッグで始点〜終点)
  let drawCb: ((a: { lat: number; lon: number }, b: { lat: number; lon: number }) => void) | null = null;
  let drawFrom: L.LatLng | null = null;
  let drawTo: L.LatLng | null = null;
  let rubber: L.Polyline | null = null;
  const clearRubber = () => { rubber?.remove(); rubber = null; drawFrom = null; drawTo = null; };

  const detachPointer = attachSinglePointer(el, {
    enabled: () => !!(drawCb || editCb),
    start(e) {
      const p = toLatLng(e);
      if (drawCb) { drawFrom = p; drawTo = p; } else lastPos = p;
    },
    move(e) {
      const p = toLatLng(e);
      if (drawCb && drawFrom) {
        drawTo = p;
        if (rubber) rubber.setLatLngs([drawFrom, drawTo]);
        else rubber = L.polyline([drawFrom, drawTo], { color: COLOR.selected, weight: 3, dashArray: '6 4', interactive: false }).addTo(map);
      } else if (editCb && lastPos) {
        editCb(p.lat - lastPos.lat, p.lng - lastPos.lng);
        lastPos = p;
      }
    },
    end() {
      lastPos = null;
      const a = drawFrom, b = drawTo, cb = drawCb;
      clearRubber();
      // 1m 未満(クリック・タップだけ)は、ラインとして扱わない
      if (cb && a && b && a.distanceTo(b) >= 1) cb({ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng });
    },
    cancel() { lastPos = null; clearRubber(); },
  });

  // 編集用のつまみ(端点・線の中心)
  const handleLayer = L.layerGroup().addTo(map);

  return {
    setDrawMode(cb) {
      drawCb = cb; clearRubber();
      if (cb) map.dragging.disable(); else if (!editCb) map.dragging.enable();
      el.classList.toggle('draw-mode', !!cb);
    },
    setHandles(handles, onMove) {
      handleLayer.clearLayers();
      for (const h of handles) {
        const icon = L.divIcon({ className: `edit-handle${h.mid ? ' mid' : ''}`, html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] });
        const m = L.marker([h.lat, h.lon], { icon, draggable: true, keyboard: false, zIndexOffset: 2000 }).addTo(handleLayer);
        m.on('drag', () => { const p = m.getLatLng(); onMove(h.id, p.lat, p.lng, false); });
        m.on('dragend', () => { const p = m.getLatLng(); onMove(h.id, p.lat, p.lng, true); });
      }
    },
    setEditDrag(cb) {
      editCb = cb; lastPos = null; clearRubber();
      if (cb) map.dragging.disable(); else map.dragging.enable();
      el.classList.toggle('edit-drag', !!cb);
    },
    setTracks(tracks: MapTrack[]) {
      trackLayer.clearLayers();
      bounds = null;
      widthLayers = [];
      for (const t of tracks) {
        const ll = t.points.map(([lat, lon]) => L.latLng(lat, lon));
        if (!ll.length) continue;
        if (t.heat) {
          // ヒートマップ: 縁取り無しで、加減速の色だけを細く描く(車の見分けは三角形の色で)
          for (const r of t.heat) {
            const layer = L.polyline(ll.slice(r.from, r.to + 1), { color: r.color, weight: HEAT_WIDTH, opacity: 1, interactive: false, lineCap: 'butt', className: 'trk-line' }).addTo(trackLayer);
            widthLayers.push({ layer, base: HEAT_WIDTH });
          }
        } else {
          const layer = L.polyline(ll, { color: t.color, weight: LINE_WIDTH, opacity: 1, interactive: false, className: 'trk-line' }).addTo(trackLayer);
          widthLayers.push({ layer, base: LINE_WIDTH, min: t.minWidth });
        }
        const b = L.latLngBounds(ll);
        bounds = bounds ? bounds.extend(b) : b;
      }
      applyWidths();
    },
    setLines(lines: MapLine[]) {
      lineLayer.clearLayers();
      lineBounds = null;
      for (const l of lines) {
        const a = L.latLng(l.line.a.lat, l.line.a.lon), b = L.latLng(l.line.b.lat, l.line.b.lon);
        lineBounds = lineBounds ? lineBounds.extend(a).extend(b) : L.latLngBounds([a, b]);
        if (l.before) {
          // 補正前: 灰色の破線(補正後の線の下に描くため、配列の先に置くこと)。名前は出さない
          L.polyline([a, b], { color: COLOR.shadow, weight: 5, opacity: 0.35, interactive: false }).addTo(lineLayer);
          L.polyline([a, b], { color: COLOR.before, weight: 3, opacity: 1, dashArray: '6 5', interactive: false }).addTo(lineLayer);
          continue;
        }
        const color = l.selected ? COLOR.selected : l.kind === 'control' ? COLOR.control : COLOR.sector;
        L.polyline([a, b], { color: COLOR.shadow, weight: 6 * lineScale, opacity: 0.4, interactive: false, className: 'ln-line' }).addTo(lineLayer);
        L.polyline([a, b], { color, weight: (l.selected ? 4 : 3) * lineScale, opacity: 1, interactive: false, className: 'ln-line' }).addTo(lineLayer);
        L.marker(b, { icon: labelIcon(l.label, l.kind), interactive: false, keyboard: false }).addTo(lineLayer);
      }
    },
    setCars(list: MapCar[]) {
      const live = new Set(list.map((c) => c.slot));
      for (const [slot, m] of cars) if (!live.has(slot)) { m.remove(); cars.delete(slot); }
      for (const c of list) {
        const pos = L.latLng(c.lat, c.lon);
        let m = cars.get(c.slot);
        if (m) m.setLatLng(pos);
        else {
          m = L.marker(pos, { icon: carIcon(c.slot), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
          cars.set(c.slot, m);
        }
        // 三角形を進行方向へ向ける
        const tri = m.getElement()?.querySelector<SVGElement>('.car-tri');
        // 再生中は毎コマ呼ばれるので、どれも値が変わったときだけ書く(案件 36)
        const rot = `rotate(${Math.round(c.heading)}deg)`;
        if (tri && tri.style.transform !== rot) tri.style.transform = rot;
        // 引き出し線と文字(画面上の位置は車からの一定のずれなので、地図を動かしても付いてくる)
        let lm = labels.get(c.slot);
        if (c.label === undefined) { if (lm) { lm.remove(); labels.delete(c.slot); } continue; }
        if (lm) lm.setLatLng(pos);
        else {
          lm = L.marker(pos, { icon: labelIcon2(c.slot), interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(map);
          labels.set(c.slot, lm);
        }
        const el = lm.getElement();
        const txt = el?.querySelector<HTMLElement>('.lbl-txt');
        if (txt && txt.textContent !== c.label) txt.textContent = c.label;
        const [dx, dy] = labelOffset(c.slot, c.heading);
        const ln = el?.querySelector<SVGLineElement>('line');
        if (ln && (ln.getAttribute('x2') !== String(dx) || ln.getAttribute('y2') !== String(dy))) {
          ln.setAttribute('x2', String(dx)); ln.setAttribute('y2', String(dy));
        }
        if (txt && (txt.style.left !== `${dx}px` || txt.style.top !== `${dy}px`)) {
          txt.style.left = `${dx}px`; txt.style.top = `${dy}px`;
          txt.style.transform = `translate(${dx < -8 ? '-100%' : dx > 8 ? '0' : '-50%'},${Math.abs(dx) <= 8 ? (dy < 0 ? '-100%' : '0') : '-50%'})`;
        }
      }
      for (const [slot, lm] of labels) if (!live.has(slot)) { lm.remove(); labels.delete(slot); }
    },
    setCenter(lat: number, lon: number) {
      // 1 画素も動かないときは何もしない(Leaflet は動かなくても moveend を出し、線をすべて描き直すため。案件 36)
      const p = map.latLngToContainerPoint(L.latLng(lat, lon)), size = map.getSize();
      if (!panNeeded(p.x - size.x / 2, p.y - size.y / 2)) return;
      map.panTo(L.latLng(lat, lon), { animate: false });
    },
    onUserDrag(cb: () => void) { map.on('dragstart', cb); },
    // ドラッグを離したあとの慣性が止まった(moveend)ときに通知する
    onUserDragEnd(cb: () => void) {
      map.on('dragstart', () => { dragging = true; });
      map.on('moveend', () => { if (dragging) { dragging = false; cb(); } });
    },
    fit() { const b = bounds ?? lineBounds; if (b) map.fitBounds(b, { padding: [32, 32], maxZoom: 18, animate: false }); },
    setView(lat, lon, zoom) { map.setView([lat, lon], zoom, { animate: false }); },
    getView() { const c = map.getCenter(); return { lat: c.lat, lon: c.lng, zoom: map.getZoom() }; },
    onZoomChange(cb: (zoom: number) => void) { map.on('zoomend', () => cb(map.getZoom())); },
    onViewChange(cb: () => void) { map.on('move', cb); map.on('zoomend', cb); map.on('resize', cb); },
    containerToLatLon(x, y) { const p = map.containerPointToLatLng([x, y]); return { lat: p.lat, lon: p.lng }; },
    fitBox(b, padding) {
      const sz = map.getSize();
      map.fitBounds([[b.south, b.west], [b.north, b.east]], { padding: [sz.x * padding, sz.y * padding], animate: false });
    },
    setGuide(g: MapGuide | null) {
      guideLayer.clearLayers();
      if (!g) return;
      for (const ln of g.grid) L.polyline(ln, { color: COLOR.grid, weight: 1, opacity: 0.45, interactive: false }).addTo(guideLayer);
      if (g.box) {
        const r: L.LatLngBoundsExpression = [[g.box.south, g.box.west], [g.box.north, g.box.east]];
        L.rectangle(r, { color: COLOR.shadow, weight: 5, opacity: 0.35, fill: false, interactive: false }).addTo(guideLayer);
        L.rectangle(r, { color: COLOR.area, weight: 3, opacity: 1, fillColor: COLOR.area, fillOpacity: 0.08, interactive: false }).addTo(guideLayer);
      }
    },
    invalidate() { map.invalidateSize(); },
    destroy() { detachPointer(); map.remove(); },
  };
}
