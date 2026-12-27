import type { Map as MLMap } from 'maplibre-gl';
import { toLonLat } from '../engine/geometry';
import type { Frame, Pt } from '../engine/types';

export interface HandleCallbacks {
  move: (index: number, lng: number, lat: number) => void;
  endDrag: () => void;
  remove: (index: number) => void;
  select: (index: number | null) => void;
  insert: (edge: number, lng: number, lat: number) => void;
  snap: (lng: number, lat: number, maxDist: number) => [number, number];
}

/**
 * Corner and midpoint handles drawn as page elements rather than map layers. They stay above the 3D buildings and take
 * ordinary mouse and keyboard events, so moving or removing a corner never depends on hitting a small circle on the map.
 */
export class Handles {
  private corners: HTMLButtonElement[] = [];
  private mids: HTMLButtonElement[] = [];
  private points: [number, number][] = [];
  private drag: { index: number; x: number; y: number; moved: boolean } | null = null;

  constructor(private map: MLMap, private cb: HandleCallbacks) {
    map.on('render', this.place);
  }

  setPlot(frame: Frame, ring: Pt[], show: boolean, selected: number | null) {
    this.points = ring.map((p) => toLonLat(frame, p[0], p[1]));
    this.sync(this.corners, this.points.length, () => this.element('corner'));
    this.sync(this.mids, this.points.length, () => this.element('plus'));
    this.corners.forEach((el, i) => {
      el.dataset.i = String(i);
      el.setAttribute('aria-label', `Corner ${i + 1}`);
      el.classList.toggle('selected', i === selected);
      el.hidden = !show;
    });
    this.mids.forEach((el, i) => {
      el.dataset.i = String(i);
      el.setAttribute('aria-label', `Add a corner on edge ${i + 1}`);
      el.hidden = !show;
    });
    this.place();
  }

  destroy() {
    this.map.off('render', this.place);
    this.onDragEnd();
    for (const el of [...this.corners, ...this.mids]) el.remove();
    this.corners = [];
    this.mids = [];
  }

  private sync(list: HTMLButtonElement[], count: number, create: () => HTMLButtonElement) {
    while (list.length < count) list.push(create());
    while (list.length > count) list.pop()!.remove();
  }

  private element(kind: 'corner' | 'plus'): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `plot-handle ${kind}`;
    // Nothing may bubble to the map: a press on a handle is never a pan, a rotation or a click on what lies beneath.
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchend']) el.addEventListener(type, (e) => e.stopPropagation());
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const i = Number(el.dataset.i);
      if (kind === 'plus') {
        const [lng, lat] = this.cb.snap(...this.at(e), 4);
        this.cb.insert(i, lng, lat);
      }
      this.beginDrag(kind === 'plus' ? i + 1 : i, e.clientX, e.clientY);
    });
    el.addEventListener('keydown', (e) => {
      const i = Number(el.dataset.i);
      if (kind === 'plus' && (e.key === 'Enter' || e.key === ' ')) {
        const a = this.points[i];
        const b = this.points[(i + 1) % this.points.length];
        if (!a || !b) return;
        e.preventDefault();
        const [lng, lat] = this.cb.snap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 4);
        this.cb.insert(i, lng, lat);
      } else if (kind === 'corner' && e.key === 'Escape') {
        el.blur();
      }
    });
    if (kind === 'corner') {
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.cb.remove(Number(el.dataset.i));
      });
      el.addEventListener('click', () => {
        el.focus({ preventScroll: true });
        this.cb.select(Number(el.dataset.i));
      });
      el.addEventListener('focus', () => this.cb.select(Number(el.dataset.i)));
    }
    this.map.getCanvasContainer().appendChild(el);
    return el;
  }

  private beginDrag(index: number, x: number, y: number) {
    this.drag = { index, x, y, moved: false };
    this.cb.select(null);
    // The click that follows a drag would land on whatever is under the pointer now; it must not reach the map.
    window.addEventListener('pointermove', this.onDragMove);
    window.addEventListener('pointerup', this.onDragEnd);
    window.addEventListener('pointercancel', this.onDragEnd);
    window.addEventListener('blur', this.onDragEnd);
  }

  private swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };

  private onDragMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) return;
    // A press that moves less than this is a click, not a drag.
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
    if (!d.moved) {
      d.moved = true;
      // From here on the click that ends the drag would land on whatever is under the pointer; it must not reach the map.
      window.addEventListener('click', this.swallow, true);
    }
    const [lng, lat] = this.cb.snap(...this.at(e), 2);
    this.cb.move(d.index, lng, lat);
  };

  private onDragEnd = () => {
    const d = this.drag;
    this.drag = null;
    window.removeEventListener('pointermove', this.onDragMove);
    window.removeEventListener('pointerup', this.onDragEnd);
    window.removeEventListener('pointercancel', this.onDragEnd);
    window.removeEventListener('blur', this.onDragEnd);
    if (d?.moved) this.cb.endDrag();
    // The browser fires the click in the same breath as the release; after that the guard is no longer wanted.
    window.setTimeout(() => window.removeEventListener('click', this.swallow, true), 0);
  };

  private at(e: { clientX: number; clientY: number }): [number, number] {
    const rect = this.map.getCanvas().getBoundingClientRect();
    const ll = this.map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
    return [ll.lng, ll.lat];
  }

  private place = () => {
    const n = this.points.length;
    if (!n) return;
    const at = this.points.map((p) => this.map.project(p));
    this.corners.forEach((el, i) => {
      const q = at[i];
      if (q) el.style.transform = `translate(${q.x}px, ${q.y}px)`;
    });
    this.mids.forEach((el, i) => {
      const a = at[i];
      const b = at[(i + 1) % n];
      if (a && b) el.style.transform = `translate(${(a.x + b.x) / 2}px, ${(a.y + b.y) / 2}px)`;
    });
  };
}
