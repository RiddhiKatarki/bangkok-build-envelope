import * as THREE from 'three';
import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MLMap } from 'maplibre-gl';
import { signedDistToLine } from '../engine/geometry';
import type { Frame, MultiPoly, Pt, Ring } from '../engine/types';

export interface EnvelopeGeometry {
  flat: MultiPoly;
  ramp: MultiPoly;
  frame: Frame;
  front: { a: Pt; b: Pt };
  roadWidth: number;
  gap: number;
  cap: number;
}

/** One floor of a scheme drawn by this layer: its plate and the levels it spans. */
export interface SchemePart {
  poly: MultiPoly;
  base: number;
  top: number;
}
export interface SchemeModel {
  frame: Frame;
  a: SchemePart[];
  b: SchemePart[];
}

const TOP_COLOR = 0xf08a2b;
const WALL_COLOR = 0xf5a85a;
const EDGE_COLOR = 0xffd9a8;
// The solid scheme is an architect's massing model: light walls, a roof a shade darker so the light brings it level with them.
const SOLID_WALL = 0xd8d2c4;
const SOLID_ROOF = 0xcdc8bc;
const SOLID_WALL_B = 0xc9d2dd;
const SOLID_ROOF_B = 0xb4bfcd;
const FLOOR_LINE_COLOR = 0x27312e;
const FLOOR_LINE_COLOR_B = 0x2b3272;
/** Floor lines are drawn this many device pixels thick, whatever the zoom. */
const LINE_PX = 1.5;

export class EnvelopeLayer implements CustomLayerInterface {
  id = 'envelope-3d';
  type: 'custom' = 'custom';
  renderingMode: '3d' = '3d';

  private map?: MLMap;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private group = new THREE.Group();
  private volume = new THREE.Group();
  private solid = new THREE.Group();
  private lines = new THREE.Group();
  private model = new THREE.Matrix4();
  private geo: EnvelopeGeometry | null = null;
  private scheme: SchemeModel | null = null;
  private opacity = 1;
  private projMatrix: THREE.Matrix4 | null = null;
  private linesStale = false;

  setGeometry(geo: EnvelopeGeometry | null): void {
    this.geo = geo;
    this.rebuild();
  }

  setVisible(v: boolean): void {
    this.volume.visible = v;
  }

  setSchemeVisible(v: boolean): void {
    this.solid.visible = v;
    this.lines.visible = v;
  }

  /** The scheme to draw solid, floor by floor; null draws none. */
  setScheme(s: SchemeModel | null): void {
    if (s === this.scheme) return;
    this.scheme = s;
    this.rebuildScheme();
  }

  /** Number of floor plates whose top edge gets a line. */
  get lineCount(): number {
    return this.scheme ? this.scheme.a.length + this.scheme.b.length : 0;
  }

  /** Number of wall and roof meshes of the solid scheme; zero when it is not drawn. */
  get buildingCount(): number {
    return this.solid.children.length;
  }

  setOpacity(v: number): void {
    this.opacity = v;
    this.rebuild();
  }

  onAdd(map: MLMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.scene.add(new THREE.AmbientLight(0xffffff, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(-0.5, -0.8, 1.4);
    this.scene.add(sun);
    map.on('move', this.onMove);
    this.group.add(this.volume, this.solid, this.lines);
    this.scene.add(this.group);
    this.rebuild();
    this.rebuildScheme();
  }

  onRemove(): void {
    this.map?.off('move', this.onMove);
    this.dispose(this.volume);
    this.dispose(this.solid);
    this.dispose(this.lines);
    this.renderer?.dispose();
    this.renderer = undefined;
    this.map = undefined;
  }

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || (!this.volume.children.length && !this.solid.children.length && !this.lines.children.length)) return;
    const m = options.defaultProjectionData.mainMatrix;
    const proj = new THREE.Matrix4().fromArray(m as unknown as ArrayLike<number>);
    this.projMatrix = proj;
    // Floor lines keep a constant pixel width, so they are rebuilt whenever the view moves.
    if (this.linesStale) {
      this.linesStale = false;
      this.rebuildLines();
    }
    this.camera.projectionMatrix.multiplyMatrices(proj, this.model);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  private dispose(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | undefined;
      mat?.dispose();
    }
  }

  private onMove = () => {
    this.linesStale = true;
  };

  /** Plot metres to the mercator units the map projects; z is metres up. */
  private placeModel(frame: Frame): void {
    const origin = MercatorCoordinate.fromLngLat([frame.lon0, frame.lat0], 0);
    const u = origin.meterInMercatorCoordinateUnits();
    this.model = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z).scale(new THREE.Vector3(u, -u, u));
  }

  private rebuildScheme(): void {
    this.dispose(this.solid);
    this.dispose(this.lines);
    const s = this.scheme;
    if (!s) return;
    this.placeModel(s.frame);
    // Walls write depth, so the depth buffer this layer shares hides the far side of the building and its internal floors.
    this.buildSolid(s.a, new THREE.MeshLambertMaterial({ color: SOLID_WALL, side: THREE.DoubleSide }), new THREE.MeshLambertMaterial({ color: SOLID_ROOF, side: THREE.DoubleSide }));
    if (s.b.length) {
      this.buildSolid(s.b, new THREE.MeshLambertMaterial({ color: SOLID_WALL_B, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }), new THREE.MeshLambertMaterial({ color: SOLID_ROOF_B, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
    }
    this.rebuildLines();
  }

  private buildSolid(parts: SchemePart[], wall: THREE.Material, roof: THREE.Material): void {
    const wallPos: number[] = [];
    const roofPos: number[] = [];
    const roofIdx: number[] = [];
    for (const part of parts) {
      for (const poly of part.poly) {
        for (const ring of [poly.outer, ...poly.holes]) {
          const n = ring.length;
          for (let i = 0; i < n; i++) {
            const p1 = ring[i];
            const p2 = ring[(i + 1) % n];
            wallPos.push(p1[0], p1[1], part.base, p2[0], p2[1], part.base, p2[0], p2[1], part.top, p1[0], p1[1], part.base, p2[0], p2[1], part.top, p1[0], p1[1], part.top);
          }
        }
        if (poly.outer.length < 3) continue;
        const tris = THREE.ShapeUtils.triangulateShape(poly.outer.map((p) => new THREE.Vector2(p[0], p[1])), poly.holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1]))));
        const offset = roofPos.length / 3;
        for (const p of poly.outer) roofPos.push(p[0], p[1], part.top);
        for (const h of poly.holes) for (const p of h) roofPos.push(p[0], p[1], part.top);
        for (const [x, y, z] of tris) roofIdx.push(offset + x, offset + y, offset + z);
      }
    }
    if (wallPos.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
      geometry.computeVertexNormals();
      this.solid.add(new THREE.Mesh(geometry, wall));
    }
    if (roofIdx.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
      geometry.setIndex(roofIdx);
      geometry.computeVertexNormals();
      this.solid.add(new THREE.Mesh(geometry, roof));
    }
  }

  private rebuildLines(): void {
    this.dispose(this.lines);
    const s = this.scheme;
    const map = this.map;
    if (!s || !map || (!s.a.length && !s.b.length)) return;
    const pitch = (map.getPitch() * Math.PI) / 180;
    const bearing = (map.getBearing() * Math.PI) / 180;
    // A floor line is drawn along the walls that face the camera, and all round the roof, which is seen from above.
    const towardX = -Math.sin(bearing);
    const towardY = -Math.cos(bearing);
    const full = this.projMatrix ? new THREE.Matrix4().multiplyMatrices(this.projMatrix, this.model) : null;
    const canvasHeight = map.getCanvas().height;
    // Device pixels per metre of height at a point; without a projection yet a rough guess serves until the first frame.
    const pxPerMetre = (x: number, y: number): number => {
      if (!full) return 4;
      const a = new THREE.Vector4(x, y, 0, 1).applyMatrix4(full);
      const b = new THREE.Vector4(x, y, 1, 1).applyMatrix4(full);
      return Math.hypot((((a.x / a.w - b.x / b.w) * canvasHeight) / 2), (((a.y / a.w - b.y / b.w) * canvasHeight) / 2));
    };
    if (!full) this.linesStale = true;
    const ribbon = (parts: SchemePart[], color: number) => {
      const positions: number[] = [];
      const top = Math.max(...parts.map((i) => i.top));
      for (const part of parts) {
        for (const poly of part.poly) {
          for (const ring of [poly.outer, ...poly.holes]) {
            const n = ring.length;
            let twiceArea = 0;
            for (let i = 0; i < n; i++) {
              const p = ring[i];
              const q = ring[(i + 1) % n];
              twiceArea += p[0] * q[1] - q[0] * p[1];
            }
            // Outers wind counter-clockwise, so their outward normal is the right-hand normal of each edge; holes are the reverse.
            const sign = twiceArea >= 0 ? 1 : -1;
            for (let i = 0; i < n; i++) {
              const p1 = ring[i];
              const p2 = ring[(i + 1) % n];
              const nx = sign * (p2[1] - p1[1]);
              const ny = -sign * (p2[0] - p1[0]);
              const len = Math.hypot(nx, ny) || 1;
              const faces = (nx * towardX + ny * towardY) / len > 0.02 && pitch > 0.08;
              if (!faces && part.top !== top) continue;
              const h1 = LINE_PX / 2 / Math.max(0.05, pxPerMetre(p1[0], p1[1]));
              const h2 = LINE_PX / 2 / Math.max(0.05, pxPerMetre(p2[0], p2[1]));
              positions.push(p1[0], p1[1], part.top - h1, p2[0], p2[1], part.top - h2, p2[0], p2[1], part.top + h2, p1[0], p1[1], part.top - h1, p2[0], p2[1], part.top + h2, p1[0], p1[1], part.top + h1);
            }
          }
        }
      }
      if (!positions.length) return null;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false, depthWrite: false }));
      mesh.renderOrder = 1;
      return mesh;
    };
    for (const [items, color] of [
      [s.a, FLOOR_LINE_COLOR],
      [s.b, FLOOR_LINE_COLOR_B],
    ] as const) {
      const mesh = items.length ? ribbon(items, color) : null;
      if (mesh) this.lines.add(mesh);
    }
  }

  private rebuild(): void {
    this.dispose(this.volume);
    const geo = this.geo;
    if (!geo) return;
    this.placeModel(geo.frame);
    const { roadWidth, gap, cap } = geo;
    const { a, b } = geo.front;
    const hAt = (p: Pt) => Math.min(cap, 2 * (roadWidth + gap + Math.max(0, signedDistToLine(p, a, b))));
    const o = this.opacity;
    const topMat = new THREE.MeshLambertMaterial({ color: TOP_COLOR, transparent: true, opacity: 0.5 * o, side: THREE.DoubleSide, depthWrite: false });
    const wallMat = new THREE.MeshLambertMaterial({ color: WALL_COLOR, transparent: true, opacity: 0.2 * o, side: THREE.DoubleSide, depthWrite: false });
    const edgeMat = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 0.95 * o });

    const flat = this.topMesh(geo.flat, () => cap, topMat);
    const ramp = this.topMesh(geo.ramp, hAt, topMat);
    if (flat) this.volume.add(flat);
    if (ramp) this.volume.add(ramp);

    const rings: Ring[] = [];
    for (const p of [...geo.flat, ...geo.ramp]) rings.push(p.outer, ...p.holes);
    const wallPos: number[] = [];
    const edgePos: number[] = [];
    for (const r of rings) {
      const n = r.length;
      for (let i = 0; i < n; i++) {
        const p1 = r[i];
        const p2 = r[(i + 1) % n];
        const z1 = hAt(p1);
        const z2 = hAt(p2);
        wallPos.push(p1[0], p1[1], 0, p2[0], p2[1], 0, p2[0], p2[1], z2, p1[0], p1[1], 0, p2[0], p2[1], z2, p1[0], p1[1], z1);
        edgePos.push(p1[0], p1[1], z1, p2[0], p2[1], z2);
      }
    }
    const walls = new THREE.BufferGeometry();
    walls.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    walls.computeVertexNormals();
    this.volume.add(new THREE.Mesh(walls, wallMat));
    const edges = new THREE.BufferGeometry();
    edges.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
    this.volume.add(new THREE.LineSegments(edges, edgeMat));
  }

  private topMesh(mp: MultiPoly, zOf: (p: Pt) => number, material: THREE.Material): THREE.Mesh | null {
    const positions: number[] = [];
    const indices: number[] = [];
    for (const poly of mp) {
      if (poly.outer.length < 3) continue;
      const contour = poly.outer.map((p) => new THREE.Vector2(p[0], p[1]));
      const holes = poly.holes.map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
      const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
      const base = positions.length / 3;
      for (const p of poly.outer) positions.push(p[0], p[1], zOf(p));
      for (const h of poly.holes) for (const p of h) positions.push(p[0], p[1], zOf(p));
      for (const [x, y, z] of tris) indices.push(base + x, base + y, base + z);
    }
    if (!indices.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return new THREE.Mesh(g, material);
  }
}
