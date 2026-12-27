import { loadClipper, setClipper } from './clipper';

export async function initEngine(): Promise<void> {
  const lib = await loadClipper();
  setClipper(lib);
}

export { evaluateScenario } from './designs';
export { computeEnvelope, computeSetbacks, allowedHeightAt, cornerBetween, cornerCut, floorMinFront, roadFrame } from './envelope';
export { area, bbox, multiArea, ensureCCW, makeFrame, toLocal, toLonLat, validateRing, dedupeRing, signedAreaRing, distToRing } from './geometry';
export { ZONE, SOURCES, PARKING, CLASS, CANAL, USE_RULES, HEIGHT } from './rules';
export { loadClipper, setClipper, intersection, union, difference } from './clipper';
export { requiredSeparation, keptExclusion, keptFootprintsInside, minDistance, SEPARATION_SOURCE } from './separation';
export { checkZone } from './zone';
export { pointInMulti } from './geometry';
export { ROAD_TOLERANCE, FRONTAGE_SEARCH, detectConflicts, detectFrontage, nearestSnap, repairFrontEdge, roadHalfWidth, frontageStreetFor } from './conflicts';
export * from './types';
