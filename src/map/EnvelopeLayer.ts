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

const TOP_COLOR = 0xf08a2b;
const WALL_COLOR = 0xf5a85a;
const EDGE_COLOR = 0xffd9a8;

export class EnvelopeLayer implements CustomLayerInterface {
  id = 'envelope-3d';
  type: 'custom' = 'custom';
  renderingMode: '3d' = '3d';

  private map?: MLMap;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private group = new THREE.Group();
  private model = new THREE.Matrix4();
  private geo: EnvelopeGeometry | null = null;
  private visible = true;
  private opacity = 1;

  setGeometry(geo: EnvelopeGeometry | null): void {
    this.geo = geo;
    this.rebuild();
  }

  setVisible(v: boolean): void {
    this.visible = v;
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
    this.scene.add(this.group);
    this.rebuild();
  }

  onRemove(): void {
    this.dispose();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.map = undefined;
  }

  render(_gl: WebGL2RenderingContext, options: CustomRenderMethodInput): void {
    if (!this.renderer || !this.geo || !this.visible || !this.group.children.length) return;
    const m = options.defaultProjectionData.mainMatrix;
    const proj = new THREE.Matrix4().fromArray(m as unknown as ArrayLike<number>);
    this.camera.projectionMatrix.multiplyMatrices(proj, this.model);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  private dispose(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    }
  }

  private rebuild(): void {
    this.dispose();
    const geo = this.geo;
    if (!geo) return;
    const { roadWidth, gap, cap } = geo;
    const { a, b } = geo.front;
    const hAt = (p: Pt) => Math.min(cap, 2 * (roadWidth + gap + Math.max(0, signedDistToLine(p, a, b))));
    const o = this.opacity;
    const topMat = new THREE.MeshLambertMaterial({ color: TOP_COLOR, transparent: true, opacity: 0.42 * o, side: THREE.DoubleSide, depthWrite: false });
    const wallMat = new THREE.MeshLambertMaterial({ color: WALL_COLOR, transparent: true, opacity: 0.16 * o, side: THREE.DoubleSide, depthWrite: false });
    const edgeMat = new THREE.LineBasicMaterial({ color: EDGE_COLOR, transparent: true, opacity: 0.95 * o });

    const flat = this.topMesh(geo.flat, () => cap, topMat);
    const ramp = this.topMesh(geo.ramp, hAt, topMat);
    if (flat) this.group.add(flat);
    if (ramp) this.group.add(ramp);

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
    this.group.add(new THREE.Mesh(walls, wallMat));
    const edges = new THREE.BufferGeometry();
    edges.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
    this.group.add(new THREE.LineSegments(edges, edgeMat));

    const origin = MercatorCoordinate.fromLngLat([geo.frame.lon0, geo.frame.lat0], 0);
    const s = origin.meterInMercatorCoordinateUnits();
    this.model = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z).scale(new THREE.Vector3(s, -s, s));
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
