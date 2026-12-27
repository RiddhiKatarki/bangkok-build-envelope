import { capsule, difference, inflate, intersection, signedAreaRing, union } from './clipper';
import { area, ensureCCW, halfPlane, multiArea, perimeter, unit, leftNormal } from './geometry';
import { CANAL, CLASS, CORNER, HEIGHT, OPEN_SPACE, SETBACK, ZONE } from './rules';
import { keptExclusion, keptFootprintsInside } from './separation';
import type { EdgeSetback, Envelope, MultiPoly, Pt, Ring, ScenarioInput } from './types';

export function computeSetbacks(input: ScenarioInput, buildingHeight: number): EdgeSetback[] {
  const n = input.plot.ring.length;
  const clearance = SETBACK.clearance(buildingHeight);
  const openings = SETBACK.openings(buildingHeight);
  const road = SETBACK.road(input.road.width);
  const fromBoundary = road.kind === 'centreline' ? road.d - input.road.width / 2 : road.d;
  const roadFromEdge = Math.max(0, fromBoundary - input.road.gap);
  const clearanceRule = { rule: `Surrounding clearance (building ${buildingHeight.toFixed(1)} m)`, value: clearance };
  const out: EdgeSetback[] = [];
  for (let i = 0; i < n; i++) {
    const canal = input.plot.canals?.find((c) => c.edge === i);
    if (input.plot.secondStreet && i === input.plot.secondStreet.edge) {
      const second = input.plot.secondStreet;
      const rule = SETBACK.road(second.width);
      const fromEdge = Math.max(0, (rule.kind === 'centreline' ? rule.d - second.width / 2 : rule.d) - input.road.gap);
      out.push({
        index: i,
        type: 'road',
        distances: [
          {
            rule: rule.kind === 'centreline' ? `Second street under 10 m: 6 m from its centreline (${second.width / 2} m of road)` : `Second street ${second.width} m: ${rule.d} m from its boundary`,
            value: fromEdge,
          },
          clearanceRule,
        ],
        applied: Math.max(fromEdge, clearance),
      });
    } else if (canal) {
      // The canal is off the plot, so its bank is the plot edge, less any gap between the two.
      const d = CANAL.setback(canal.width);
      const fromEdge = Math.max(0, d - canal.gap);
      out.push({
        index: i,
        type: 'canal',
        distances: [
          { rule: canal.width < CANAL.wide ? `${canal.name}: canal under 10 m wide, ${d} m from its bank` : `${canal.name}: canal ${canal.width} m wide, ${d} m from its bank`, value: fromEdge },
          clearanceRule,
        ],
        applied: Math.max(fromEdge, clearance),
      });
    } else if (i === input.plot.frontEdge) {
      out.push({
        index: i,
        type: 'road',
        distances: [
          {
            rule: road.kind === 'centreline'
              ? `Road under 10 m: 6 m from centreline (${input.road.width / 2} m of road + ${input.road.gap} m gap)`
              : `Road ${input.road.width} m: ${road.d.toFixed(1)} m from road boundary`,
            value: roadFromEdge,
          },
          clearanceRule,
        ],
        applied: Math.max(roadFromEdge, clearance),
      });
    } else {
      out.push({
        index: i,
        type: 'private',
        distances: [{ rule: `Wall with openings (building ${buildingHeight.toFixed(1)} m)`, value: openings }, clearanceRule],
        applied: Math.max(openings, clearance),
      });
    }
  }
  return out;
}

export function insetWith(ring: Ring, perEdge: number[]): MultiPoly {
  const min = Math.min(...perEdge);
  const base = inflate([{ outer: ring, holes: [] }], -min);
  if (!base.length) return [];
  const strips: MultiPoly[] = [];
  for (let i = 0; i < ring.length; i++) {
    if (perEdge[i] > min + 1e-9) strips.push(capsule(ring[i], ring[(i + 1) % ring.length], perEdge[i]));
  }
  if (!strips.length) return base;
  let u = strips[0];
  for (let k = 1; k < strips.length; k++) u = union(u, strips[k]);
  return difference(base, u);
}

export function buildableRegion(ring: Ring, setbacks: EdgeSetback[]): MultiPoly {
  return insetWith(ring, setbacks.map((s) => s.applied));
}

export function frontHalf(ring: Ring, frontEdge: number, distance: number): MultiPoly {
  const a = ring[frontEdge];
  const b = ring[(frontEdge + 1) % ring.length];
  return [{ outer: halfPlane(a, b, distance), holes: [] }];
}

export function clipToFront(region: MultiPoly, ring: Ring, frontEdge: number, distance: number): MultiPoly {
  const r = intersection(region, frontHalf(ring, frontEdge, distance));
  return r.filter((p) => area(p.outer) > 0.5);
}

export function floorMinFront(k: number, floorHeight: number, roadWidth: number, gap: number): number {
  return (k * floorHeight) / HEIGHT.factor - roadWidth - gap;
}

export function allowedHeightAt(distanceInsidePlot: number, roadWidth: number, gap: number): number {
  return HEIGHT.factor * (roadWidth + gap + distanceInsidePlot);
}

export function cornerBetween(ring: Ring, edgeA: number, edgeB: number): { vertex: number; angle: number } | null {
  const n = ring.length;
  let vertex = -1;
  if (edgeB === (edgeA + 1) % n) vertex = (edgeA + 1) % n;
  else if (edgeA === (edgeB + 1) % n) vertex = (edgeB + 1) % n;
  else return null;
  const v = ring[vertex];
  const other = (e: number): Pt => (e === vertex ? ring[(e + 1) % n] : ring[e]);
  const a = other(edgeA);
  const b = other(edgeB);
  const ux = a[0] - v[0];
  const uy = a[1] - v[1];
  const wx = b[0] - v[0];
  const wy = b[1] - v[1];
  const la = Math.hypot(ux, uy);
  const lb = Math.hypot(wx, wy);
  if (!la || !lb) return null;
  const cos = Math.min(1, Math.max(-1, (ux * wx + uy * wy) / (la * lb)));
  return { vertex, angle: (Math.acos(cos) * 180) / Math.PI };
}

/** The triangle that must stay free at a street corner: leg metres back along each street edge. */
export function cornerCut(ring: Ring, vertex: number, edgeA: number, edgeB: number, leg: number): { poly: MultiPoly; legs: [number, number] } {
  const n = ring.length;
  const v = ring[vertex];
  const other = (e: number): Pt => (e === vertex ? ring[(e + 1) % n] : ring[e]);
  const legOf = (e: number) => {
    const o = other(e);
    const len = Math.hypot(o[0] - v[0], o[1] - v[1]);
    const l = Math.min(leg, len / 2);
    return { pt: [v[0] + ((o[0] - v[0]) * l) / len, v[1] + ((o[1] - v[1]) * l) / len] as Pt, leg: l };
  };
  const a = legOf(edgeA);
  const b = legOf(edgeB);
  const tri: Ring = [
    [v[0], v[1]],
    [a.pt[0], a.pt[1]],
    [b.pt[0], b.pt[1]],
  ];
  if (signedAreaRing(tri) < 0) tri.reverse();
  return { poly: [{ outer: tri, holes: [] }], legs: [a.leg, b.leg] };
}

export function computeEnvelope(input: ScenarioInput): Envelope {
  const ring = ensureCCW(input.plot.ring);
  const plotArea = area(ring);
  const hf = input.floorHeight;
  const regimeFloors = Math.max(1, Math.floor((CLASS.highRiseHeight - 0.01) / hf));
  const height = regimeFloors * hf;
  const setbacks = computeSetbacks(input, height);
  const second = input.plot.secondStreet ?? null;
  const frontEdge = input.plot.frontEdge;
  const cornerGeo = second ? cornerBetween(ring, frontEdge, second.edge) : null;
  let corner: Envelope['corner'] = cornerGeo ? { ...cornerGeo, chamfer: [], legs: [0, 0] } : null;
  if (cornerGeo && cornerGeo.angle < CORNER.maxCornerAngle && second!.width >= CORNER.minStreetWidth && input.road.width >= CORNER.minStreetWidth) {
    const cut = cornerCut(ring, cornerGeo.vertex, frontEdge, second!.edge, CORNER.chamferLeg);
    const clipped = intersection(cut.poly, [{ outer: ring, holes: [] }]);
    corner = { ...cornerGeo, chamfer: clipped.length ? clipped : cut.poly, legs: cut.legs };
  }
  const kept = input.keptBuildings ?? [];
  const keptFootprints = kept.length ? keptFootprintsInside(kept, ring) : [];
  const keptFootprintArea = multiArea(keptFootprints);
  const exclusion = kept.length ? keptExclusion(kept, height, !!input.solidWalls) : [];
  const setbackRegion = buildableRegion(ring, setbacks);
  const cutOut = corner?.chamfer.length ? difference(setbackRegion, corner.chamfer) : setbackRegion;
  const buildable = exclusion.length ? difference(cutOut, exclusion) : cutOut;
  const buildableArea = multiArea(buildable);
  const residential = input.use === 'condo';
  const landRatio = residential ? OPEN_SPACE.residentialLand : OPEN_SPACE.nonResidentialLand;
  const maxFootprint = Math.max(0, Math.min(plotArea * (1 - landRatio) - keptFootprintArea, buildableArea));
  // Corner plot of two different widths: clause 46 measures height from the wider street, if the plot is 60 m or less along the narrower one.
  const edgeLen = (e: number) => {
    const a = ring[e];
    const b = ring[(e + 1) % ring.length];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  };
  const useWider = !!corner && second!.width !== input.road.width && edgeLen(second!.width < input.road.width ? second!.edge : frontEdge) <= CORNER.maxLengthNarrow;
  const heightEdge = useWider ? second!.edge : frontEdge;
  const planeWidth = useWider ? second!.width : input.road.width;
  const planeGap = useWider ? 0 : input.road.gap;
  const sFront = setbacks[heightEdge]?.applied ?? 0;
  const floors = [];
  for (let k = 1; k <= regimeFloors; k++) {
    const minFront = Math.max(sFront, floorMinFront(k, hf, planeWidth, planeGap));
    const poly = clipToFront(buildable, ring, heightEdge, minFront);
    floors.push({ k, top: k * hf, minFront, poly, area: multiArea(poly) });
  }
  const geometricCapacity = floors.reduce((s, f) => s + Math.min(f.area, maxFootprint), 0);
  const farMax = ZONE.far * plotArea;
  const osrMax = (plotArea - maxFootprint) / ZONE.osr;
  return {
    plotArea,
    perimeter: perimeter(ring),
    setbacks,
    buildable,
    buildableArea,
    maxFootprint,
    floors,
    geometricCapacity,
    farMax,
    budget: Math.min(farMax, osrMax),
    heightPlane: { width: planeWidth, gap: planeGap, frontEdge: heightEdge, cap: height, streetName: useWider ? second!.name : 'the frontage', wider: useWider },
    second: second ? { ...second, applied: setbacks[second.edge]?.applied ?? 0 } : null,
    corner,
    throughLot: !!second && !cornerGeo,
    keptFootprints,
    keptFootprintArea,
    exclusion,
    regime: {
      floors: regimeFloors,
      height,
      highRise: false,
      large: geometricCapacity > CLASS.largeArea || (height >= CLASS.largeHeight && geometricCapacity > CLASS.largeHeightArea),
    },
  };
}

export interface RoadFrame {
  a: Pt;
  u: Pt;
  n: Pt;
  toXY: (uu: number, nn: number) => Pt;
  toUN: (p: Pt) => [number, number];
}

export function roadFrame(ring: Ring, frontEdge: number): RoadFrame {
  const a = ring[frontEdge];
  const b = ring[(frontEdge + 1) % ring.length];
  const u = unit(a, b);
  const n = leftNormal(a, b);
  return {
    a,
    u,
    n,
    toXY: (uu, nn) => [a[0] + u[0] * uu + n[0] * nn, a[1] + u[1] * uu + n[1] * nn],
    toUN: (p) => {
      const dx = p[0] - a[0];
      const dy = p[1] - a[1];
      return [dx * u[0] + dy * u[1], dx * n[0] + dy * n[1]];
    },
  };
}

export function rectInFrame(f: RoadFrame, u0: number, u1: number, n0: number, n1: number): Ring {
  return [f.toXY(u0, n0), f.toXY(u1, n0), f.toXY(u1, n1), f.toXY(u0, n1)];
}
