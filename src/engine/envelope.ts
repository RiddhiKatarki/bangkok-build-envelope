import { capsule, difference, inflate, intersection, union } from './clipper';
import { area, ensureCCW, halfPlane, multiArea, perimeter, unit, leftNormal } from './geometry';
import { CLASS, HEIGHT, OPEN_SPACE, SETBACK, ZONE } from './rules';
import { keptExclusion, keptFootprintsInside } from './separation';
import type { EdgeSetback, Envelope, MultiPoly, Pt, Ring, ScenarioInput } from './types';

export function computeSetbacks(input: ScenarioInput, buildingHeight: number): EdgeSetback[] {
  const n = input.plot.ring.length;
  const clearance = SETBACK.clearance(buildingHeight);
  const openings = SETBACK.openings(buildingHeight);
  const road = SETBACK.road(input.road.width);
  const fromBoundary = road.kind === 'centreline' ? road.d - input.road.width / 2 : road.d;
  const roadFromEdge = Math.max(0, fromBoundary - input.road.gap);
  const out: EdgeSetback[] = [];
  for (let i = 0; i < n; i++) {
    if (i === input.plot.frontEdge) {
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
          { rule: `Surrounding clearance (building ${buildingHeight.toFixed(1)} m)`, value: clearance },
        ],
        applied: Math.max(roadFromEdge, clearance),
      });
    } else {
      out.push({
        index: i,
        type: 'private',
        distances: [
          { rule: `Wall with openings (building ${buildingHeight.toFixed(1)} m)`, value: openings },
          { rule: `Surrounding clearance (building ${buildingHeight.toFixed(1)} m)`, value: clearance },
        ],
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

export function computeEnvelope(input: ScenarioInput): Envelope {
  const ring = ensureCCW(input.plot.ring);
  const plotArea = area(ring);
  const hf = input.floorHeight;
  const regimeFloors = Math.max(1, Math.floor((CLASS.highRiseHeight - 0.01) / hf));
  const height = regimeFloors * hf;
  const setbacks = computeSetbacks(input, height);
  const kept = input.keptBuildings ?? [];
  const keptFootprints = kept.length ? keptFootprintsInside(kept, ring) : [];
  const keptFootprintArea = multiArea(keptFootprints);
  const exclusion = kept.length ? keptExclusion(kept, height, !!input.solidWalls) : [];
  const setbackRegion = buildableRegion(ring, setbacks);
  const buildable = exclusion.length ? difference(setbackRegion, exclusion) : setbackRegion;
  const buildableArea = multiArea(buildable);
  const residential = input.use === 'condo';
  const landRatio = residential ? OPEN_SPACE.residentialLand : OPEN_SPACE.nonResidentialLand;
  const maxFootprint = Math.max(0, Math.min(plotArea * (1 - landRatio) - keptFootprintArea, buildableArea));
  const sFront = setbacks[input.plot.frontEdge]?.applied ?? 0;
  const floors = [];
  for (let k = 1; k <= regimeFloors; k++) {
    const minFront = Math.max(sFront, floorMinFront(k, hf, input.road.width, input.road.gap));
    const poly = clipToFront(buildable, ring, input.plot.frontEdge, minFront);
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
    heightPlane: { width: input.road.width, gap: input.road.gap, frontEdge: input.plot.frontEdge, cap: height },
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
