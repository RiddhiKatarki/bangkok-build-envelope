import type { Map as MLMap } from 'maplibre-gl';
import { toLonLat } from '../engine/geometry';
import type { Frame, Ring } from '../engine/types';

export const ORBIT = {
  /** Tilt of the orbit, in degrees from straight down. */
  pitch: 58,
  minPitch: 20,
  maxPitch: 72,
  /** Ground kept in view around the plot, in metres. */
  contextM: 15,
  /** Room left free for the stage's overlays, in CSS pixels. */
  marginPx: 60,
  /** The automatic turn, in degrees per second: one revolution in 45 s. */
  degPerSecond: 8,
  /** After a drag or a wheel turn, the view waits this long before turning on its own again. */
  resumeDelayMs: 3000,
  /** Zoom range around the fitted zoom: how much farther and nearer the wheel can go. */
  zoomOut: 2,
  zoomIn: 3,
  /** A drag turns the view by this many degrees per pixel; a vertical drag tilts it at the same rate. */
  degPerPx: 0.22,
  /** Zoom change per pixel of wheel travel. */
  zoomPerPx: 0.0022,
};

/** Metres per pixel at zoom 0 on the equator (512-pixel tiles), the scale MapLibre's zoom is defined by. */
const M_PER_PX0 = 78271.517;
/** MapLibre's default vertical field of view is 36.87°, so the focal length in pixels is 1.5 times the stage height. */
const FOCAL_HEIGHTS = 1.5;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Any bearing, folded into the range MapLibre reports (-180, 180]. */
export function wrapBearing(b: number): number {
  return ((((b + 180) % 360) + 360) % 360) - 180;
}

export interface OrbitFit {
  center: [number, number];
  zoom: number;
  /** Padding that drops the plot in the frame when the near ground takes more room than the building above the far ground. */
  paddingTop: number;
  /** Padding that lifts it when the opposite holds, as for a very tall building. */
  paddingBottom: number;
}

/**
 * The camera that keeps a plot on screen from every side, as MapLibre's pinhole camera sees it. The plot's bounding
 * circle, widened by a ring of context, must fit across the stage; up the stage, the near edge of the circle (which
 * perspective enlarges) and the building's top above the far edge (which it shrinks) must fit together. Both are
 * solved for the camera's distance, so the fit holds for any bearing.
 */
export function orbitFit(ring: Ring, frame: Frame, width: number, height: number, pitchDeg = ORBIT.pitch, topHeight = 12, marginPx = ORBIT.marginPx, contextM = ORBIT.contextM): OrbitFit {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of ring) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let r = 0;
  for (const [x, y] of ring) r = Math.max(r, Math.hypot(x - cx, y - cy));
  r += contextM;
  const p = (pitchDeg * Math.PI) / 180;
  const cos = Math.cos(p);
  const sin = Math.sin(p);
  const [lng, lat] = toLonLat(frame, cx, cy);
  const innerW = Math.max(1, width - 2 * marginPx);
  const innerH = Math.max(1, height - 2 * marginPx);
  const f = FOCAL_HEIGHTS * height;
  // Pixels below the centre of the circle's near edge, and above it of the building top over the far edge, for a camera
  // D away: f·cos·r / (D − sin·r) and f·(cos·r + sin·h) / (D + sin·r). Their sum equals innerH at the larger root.
  const near = f * cos * r;
  const far = f * (cos * r + sin * topHeight);
  const a = innerH;
  const b = -(near + far);
  const c = (far - near) * sin * r - innerH * sin * sin * r * r;
  const distV = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
  // Across the stage the circle is widest at its centre line.
  const distH = (f * 2 * r) / innerW;
  // The camera must stay beyond the near edge of the circle.
  const dist = Math.max(distV, distH, sin * r * 1.05 + 1);
  const mpp = dist / f;
  const zoom = Math.log2((M_PER_PX0 * Math.cos((lat * Math.PI) / 180)) / mpp);
  const drop = near / (dist - sin * r) - far / (dist + sin * r);
  return {
    center: [lng, lat],
    zoom,
    paddingTop: clamp(drop, 0, height / 2 - marginPx),
    paddingBottom: clamp(-drop, 0, height / 2 - marginPx),
  };
}

/** Turns the view around the map's centre by itself, and by hand: drag to turn or tilt, wheel to change distance. */
export class OrbitController {
  private spin = true;
  private idleUntil = 0;
  private frame = 0;
  private last = 0;
  private drag: { id: number; x: number; y: number; bearing: number; pitch: number } | null = null;
  private pointers = new Set<number>();
  private targetZoom: number;
  private wheelAt = 0;
  private readonly el: HTMLElement;

  constructor(
    private readonly map: MLMap,
    private readonly zoomRange: [number, number],
  ) {
    this.el = map.getCanvasContainer();
    this.targetZoom = map.getZoom();
  }

  start(): void {
    this.el.addEventListener('pointerdown', this.onDown);
    this.el.addEventListener('pointermove', this.onMove);
    this.el.addEventListener('pointerup', this.onUp);
    this.el.addEventListener('pointercancel', this.onUp);
    this.el.addEventListener('wheel', this.onWheel, { passive: false });
    // The camera has arrived by now; wheel zooms build on wherever it is.
    this.targetZoom = this.map.getZoom();
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Whether the view should turn on its own; a drag still holds it back for a moment afterwards. */
  setSpin(on: boolean): void {
    this.spin = on;
    if (on) this.idleUntil = 0;
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.el.removeEventListener('pointerdown', this.onDown);
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerup', this.onUp);
    this.el.removeEventListener('pointercancel', this.onUp);
    this.el.removeEventListener('wheel', this.onWheel);
    this.drag = null;
    this.pointers.clear();
  }

  private tick = (now: number) => {
    // A long gap between frames (a hidden tab) must not become a jump; a slow machine still turns at full speed.
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    // Outside a run of wheel turns, the next one starts from where the camera is, not from an old target.
    if (now - this.wheelAt > 600) this.targetZoom = this.map.getZoom();
    if (this.spin && !this.drag && now >= this.idleUntil) this.map.jumpTo({ bearing: wrapBearing(this.map.getBearing() + ORBIT.degPerSecond * dt) });
    this.frame = requestAnimationFrame(this.tick);
  };

  private hold(): void {
    this.idleUntil = performance.now() + ORBIT.resumeDelayMs;
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.pointers.add(e.pointerId);
    // A second finger belongs to MapLibre's pinch; the drag steps aside until every finger is up.
    if (this.pointers.size > 1) {
      this.drag = null;
      return;
    }
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, bearing: this.map.getBearing(), pitch: this.map.getPitch() };
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone; the drag ends on its own */
    }
    this.hold();
  };

  private onMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    // Dragging right turns the map clockwise, as if the hand pulled it; dragging down lowers the camera.
    this.map.jumpTo({ bearing: wrapBearing(d.bearing - (e.clientX - d.x) * ORBIT.degPerPx), pitch: clamp(d.pitch + (e.clientY - d.y) * ORBIT.degPerPx, ORBIT.minPitch, ORBIT.maxPitch) });
    this.hold();
  };

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    if (this.drag?.id === e.pointerId) this.drag = null;
    this.hold();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.wheelAt = performance.now();
    this.targetZoom = clamp(this.targetZoom - e.deltaY * ORBIT.zoomPerPx, this.zoomRange[0], this.zoomRange[1]);
    this.map.easeTo({ zoom: this.targetZoom, duration: 160 });
    this.hold();
  };
}
