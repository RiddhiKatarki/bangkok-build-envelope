import { difference, inflate, intersection, loadClipper, setClipper, union } from './clipper';
import { allPointsInside, area, ensureCCW, multiArea } from './geometry';
import { CANAL, CLASS, CORNER, EIA, FLOOR_MIN, OPEN_SPACE, PARKING, SETBACK, USE_RULES, ZONE } from './rules';
import { buildableRegion, clipToFront, computeEnvelope, computeSetbacks, floorMinFront, insetWith, rectInFrame, roadFrame } from './envelope';
import type { Design, Envelope, FloorPlate, MultiPoly, Ring, RuleResult, ScenarioInput, ScenarioResult } from './types';
import type { RoadFrame } from './envelope';
import { keptExclusion, minDistance, requiredSeparation, SEPARATION_SOURCE } from './separation';
import { pointInRing } from './clipper';

const pct = (v: number) => Math.round(v * 1000) / 10;
const clause = <T extends { clause: string }>(s: T, c: string): T => ({ ...s, clause: c });

function parkingRequirement(input: ScenarioInput, gfa: number, height: number) {
  const large = gfa > CLASS.largeArea || (height >= CLASS.largeHeight && gfa > CLASS.largeHeightArea);
  const usable = gfa * input.efficiency;
  const perArea = large ? Math.ceil(gfa / PARKING.perArea) : 0;
  if (input.use === 'condo') {
    const units = Math.max(1, Math.round(usable / input.unitSize));
    const perUnits = Math.ceil(units / (input.unitSize >= 60 ? 1 : 2));
    return { large, units, usable, operating: 0, required: Math.max(perArea, perUnits), perArea, perUse: perUnits };
  }
  const operating = gfa * input.officeRatio;
  const perOffice = operating >= PARKING.officeMinArea ? Math.ceil(operating / PARKING.officePerArea) : 0;
  return { large, units: 0, usable, operating, required: Math.max(perArea, perOffice), perArea, perUse: perOffice };
}

function extentAlong(f: RoadFrame, m: MultiPoly) {
  let uMin = Infinity;
  let uMax = -Infinity;
  for (const p of m) {
    for (const v of p.outer) {
      const [uu] = f.toUN(v);
      if (uu < uMin) uMin = uu;
      if (uu > uMax) uMax = uu;
    }
  }
  return { uMin, uMax };
}

function designChecks(input: ScenarioInput, d: Design, env: Envelope): RuleResult[] {
  const residential = input.use === 'condo';
  const A = env.plotArea;
  const W = input.road.width;
  const out: RuleResult[] = [];
  const far = d.gfa / A;
  const transit = input.transit && input.transit.distance <= USE_RULES.transitRadius ? input.transit : null;
  const transitText = transit ? `${transit.station} is ${Math.round(transit.distance)} m away` : input.transit ? `${input.transit.station} is ${Math.round(input.transit.distance)} m away, over ${USE_RULES.transitRadius} m` : '';
  out.push({
    id: 'FAR', title: 'Floor area ratio', status: far <= ZONE.far + 1e-9 ? 'pass' : 'fail', required: ZONE.far, actual: Math.round(far * 1000) / 1000, unit: ':1', source: ZONE.source,
    note: `${d.gfa.toFixed(0)} m² of ${env.farMax.toFixed(0)} m² allowed (${pct(d.gfa / env.farMax)}% used)`, group: 'area',
  });
  out.push({
    id: 'OSR', title: 'Zoning open space ratio', status: d.osr >= ZONE.osr - 1e-9 ? 'pass' : 'fail', required: ZONE.osr * 100, actual: pct(d.osr), unit: '%', source: ZONE.source,
    note: `Open ground ${d.open.toFixed(0)} m² ÷ floor area ${d.gfa.toFixed(0)} m²`, group: 'space',
  });
  const landRatio = residential ? OPEN_SPACE.residentialLand : OPEN_SPACE.nonResidentialLand;
  out.push({
    id: 'OPEN_LAND', title: 'Open space, share of land', status: d.openRatio >= landRatio - 1e-9 ? 'pass' : 'fail', required: landRatio * 100, actual: pct(d.openRatio), unit: '%', source: OPEN_SPACE.landSource,
    note: `${d.open.toFixed(0)} m² open of ${A.toFixed(0)} m² land`, group: 'space',
  });
  const maxPlate = Math.max(...d.plates.map((p) => p.area));
  const plateRatio = residential ? OPEN_SPACE.residentialPlate : OPEN_SPACE.nonResidentialPlate;
  out.push({
    id: 'OPEN_PLATE', title: 'Open space vs largest floor plate', status: d.open >= plateRatio * maxPlate - 1e-6 ? 'pass' : 'fail', required: Math.round(plateRatio * maxPlate), actual: Math.round(d.open), unit: 'm²', source: OPEN_SPACE.plateSource,
    note: `${plateRatio * 100}% of the ${maxPlate.toFixed(0)} m² plate = ${(plateRatio * maxPlate).toFixed(0)} m²`, group: 'space',
  });
  const permeableNeeded = ZONE.permeable * d.open;
  out.push({
    id: 'PERMEABLE', title: 'Permeable planting area', status: d.parking ? (d.plantingArea >= permeableNeeded - 1e-6 ? 'pass' : 'fail') : 'review', required: Math.round(permeableNeeded), actual: Math.round(d.plantingArea), unit: 'm²', source: clause(ZONE.source, 'Clause 13, permeable area'),
    note: d.parking ? `${d.parking.pavedArea.toFixed(0)} m² paved parking and driveway leaves ${d.plantingArea.toFixed(0)} m² to plant` : 'Capacity study: planting depends on where a parking structure is placed', group: 'space',
  });
  const sFrontRule = SETBACK.road(W);
  out.push({
    id: 'SET_ROAD', title: 'Road setback', status: d.frontSetback >= d.frontRequired - 1e-6 ? 'pass' : 'fail', required: Math.round(d.frontRequired * 100) / 100, actual: Math.round(d.frontSetback * 100) / 100, unit: 'm', source: SETBACK.roadSource,
    note: sFrontRule.kind === 'centreline' ? `6 m from the centreline of a ${W} m road = ${(6 - W / 2 - input.road.gap).toFixed(1)} m inside the plot` : `${sFrontRule.d} m from the road boundary`, group: 'space',
  });
  out.push({
    id: 'SET_PRIVATE', title: 'Private boundary setback', status: 'pass', required: d.privateSetback, actual: d.privateSetback, unit: 'm', source: SETBACK.openingsSource,
    note: `Walls with openings at ${d.height.toFixed(1)} m: ${SETBACK.openings(d.height)} m; surrounding clearance ${SETBACK.clearance(d.height)} m`, group: 'space',
  });
  for (const s of env.setbacks) {
    if (s.type !== 'canal') continue;
    const canal = input.plot.canals?.find((c) => c.edge === s.index)!;
    out.push({
      id: 'SET_CANAL', title: 'Canal setback', status: 'pass', required: CANAL.setback(canal.width), actual: Math.round((s.applied + canal.gap) * 10) / 10, unit: 'm', source: CANAL.source,
      note: `${canal.name} runs along edge ${s.index + 1}, taken as ${canal.width} m wide: ${canal.width < CANAL.wide ? 'a canal under 10 m wide needs 3 m' : 'a canal 10 m or wider needs 6 m'} from its bank. Parking areas, fences and drains may stay in the strip`, group: 'space',
    });
  }
  const top = d.plates[d.plates.length - 1];
  out.push({
    id: 'HEIGHT_ROAD',
    title: d.usedWider ? 'Height plane from the wider street' : 'Road height plane',
    status: top.top <= 2 * (d.heightWidth + d.heightGap + top.minFront) + 1e-6 ? 'pass' : 'fail',
    required: top.top,
    actual: Math.round(2 * (d.heightWidth + d.heightGap + top.minFront) * 10) / 10,
    unit: 'm',
    source: d.usedWider ? CORNER.heightSource : SETBACK.heightSource,
    note: `Top floor at ${top.top.toFixed(1)} m starts ${top.minFront.toFixed(1)} m in from a ${d.heightWidth} m street; allowed 2 × (${d.heightWidth} + ${d.heightGap} + ${top.minFront.toFixed(1)}) = ${(2 * (d.heightWidth + d.heightGap + top.minFront)).toFixed(1)} m`, group: 'space',
  });
  const second = input.plot.secondStreet ?? null;
  if (second && env.corner) {
    const wider = Math.max(second.width, W);
    const narrower = Math.min(second.width, W);
    const widerName = second.width > W ? second.name : 'the frontage';
    const narrowerName = second.width > W ? 'the frontage' : second.name;
    out.push({
      id: 'CORNER_HEIGHT',
      title: 'Corner plot: height measured from the wider street',
      status: 'pass',
      required: CORNER.maxLengthNarrow,
      actual: d.narrowLength === null ? undefined : Math.round(d.narrowLength),
      unit: 'm along the narrower street',
      source: CORNER.heightSource,
      note: d.usedWider
        ? `Building is ${d.narrowLength?.toFixed(0)} m along ${narrowerName} (${narrower} m), within the 60 m limit, so height is measured from ${widerName} (${wider} m).`
        : `Building is ${d.narrowLength?.toFixed(0)} m along ${narrowerName} (${narrower} m), over the 60 m limit, so height is measured from the nearest street instead.`,
      group: 'space',
    });
    if (env.corner.chamfer.length) {
      out.push({
        id: 'CORNER_CUT',
        title: 'Corner cut kept clear',
        status: 'pass',
        required: CORNER.chamferLeg,
        actual: Math.min(...env.corner.legs),
        unit: 'm',
        source: CORNER.cutSource,
        note: `${env.corner.legs[0].toFixed(1)} m and ${env.corner.legs[1].toFixed(1)} m cut back along the two streets at the ${env.corner.angle.toFixed(0)}° corner; nothing is built in the cut`,
        group: 'space',
      });
    }
  } else if (second && env.throughLot) {
    out.push({
      id: 'THROUGH_LOT',
      title: 'Through lot: streets on opposite sides',
      status: 'review',
      source: CORNER.heightSource,
      note: 'Clause 45 may allow height from the wider street when the two streets are 60 m apart or less. Not evaluated here; height is measured from the frontage.',
      group: 'space',
    });
  }
  const kept = input.keptBuildings ?? [];
  if (kept.length) {
    const ok = (d.separationActual ?? 0) >= (d.separationRequired ?? 0) - 0.01;
    out.push({
      id: 'SEPARATION',
      title: 'Distance to kept buildings',
      status: ok ? 'pass' : 'fail',
      required: d.separationRequired ?? undefined,
      actual: d.separationActual === null ? undefined : Math.round(d.separationActual * 10) / 10,
      unit: 'm',
      source: SEPARATION_SOURCE,
      note: `${kept.length} kept building${kept.length === 1 ? '' : 's'}: ${d.separationRequired} m required from a ${d.regimeHeight.toFixed(1)} m new building with ${input.solidWalls ? 'solid walls' : 'walls with openings'}. Kept heights are estimates.`,
      group: 'space',
    });
  } else {
    out.push({ id: 'SEPARATION', title: 'Distance to kept buildings', status: 'na', source: SEPARATION_SOURCE, note: 'All existing buildings on the plot are cleared, so no wall-to-wall distance applies', group: 'space' });
  }
  out.push({
    id: 'EXISTING',
    title: 'Existing buildings on the plot',
    status: 'info',
    group: 'space',
    note: `${input.clearedCount ?? 0} to be cleared${input.clearedArea ? ` (about ${Math.round(input.clearedArea)} m² inside the plot)` : ''}, ${kept.length} kept`,
  });
  const highRise = d.height >= CLASS.highRiseHeight;
  out.push({
    id: 'CLASS_HIGHRISE', title: 'High-rise threshold', status: highRise ? 'review' : 'pass', required: CLASS.highRiseHeight, actual: d.height, unit: 'm', source: CLASS.highRiseSource,
    note: highRise ? '23 m or taller: high-rise rules apply and are not evaluated here' : 'Below 23 m, so the high-rise regulation does not apply', group: 'zone',
  });
  out.push({
    id: 'CLASS_LARGE', title: 'Large building', status: 'info', source: CLASS.largeSource,
    note: d.large ? `Over 2,000 m²: large-building rules apply (parking 1 per 120 m², fire stair from 4 floors)` : 'Under 2,000 m² and under 15 m with 1,000 m²', group: 'zone',
  });
  out.push({
    id: 'CLASS_XL', title: 'Extra-large building', status: d.gfa >= CLASS.extraLargeArea ? 'review' : 'pass', required: CLASS.extraLargeArea, actual: Math.round(d.gfa), unit: 'm²', source: CLASS.highRiseSource,
    note: d.gfa >= CLASS.extraLargeArea ? '10,000 m² or more: extra-large building rules apply' : 'Below 10,000 m²', group: 'zone',
  });
  if (input.use === 'condo') {
    const over = d.gfa > USE_RULES.condoMaxArea;
    const byRoad = W >= USE_RULES.condoRoadWidth;
    const ok = !over || byRoad || !!transit;
    const byStation = ok && over && !byRoad;
    out.push({
      id: 'USE_CONDO', title: 'Condominium permitted in Y.6', status: ok ? 'pass' : 'fail', required: byStation ? USE_RULES.transitRadius : USE_RULES.condoMaxArea, actual: byStation ? Math.round(transit!.distance) : Math.round(d.gfa), unit: byStation ? 'm to the station' : 'm²', source: USE_RULES.source,
      note: !over
        ? `Up to ${USE_RULES.condoMaxArea.toLocaleString()} m² is allowed on any road`
        : byRoad
          ? `Over ${USE_RULES.condoMaxArea.toLocaleString()} m²: allowed on a ${USE_RULES.condoRoadWidth} m road`
          : transit
            ? `Over ${USE_RULES.condoMaxArea.toLocaleString()} m²: ${transitText}, within ${USE_RULES.transitRadius} m of a station, so the ${USE_RULES.condoRoadWidth} m road condition does not apply`
            : `Over ${USE_RULES.condoMaxArea.toLocaleString()} m² needs a ${USE_RULES.condoRoadWidth} m road or a station within ${USE_RULES.transitRadius} m; this road is assumed ${W} m${transitText ? ` and ${transitText}` : ''}`,
      group: 'zone',
    });
  } else {
    const band = USE_RULES.officeBands.find((b) => d.operating <= b.max);
    const byRoad = !!band && (band.road === 0 || W >= band.road);
    const ok = byRoad || (!!band && !!transit);
    const byStation = ok && !byRoad;
    out.push({
      id: 'USE_OFFICE', title: 'Office permitted in Y.6', status: ok ? 'pass' : 'fail', required: !band ? USE_RULES.officeMaxArea : byStation ? USE_RULES.transitRadius : band.road, actual: !band ? Math.round(d.operating) : byStation ? Math.round(transit!.distance) : W, unit: !band ? 'm²' : byStation ? 'm to the station' : 'm of road', source: USE_RULES.source,
      note: !band
        ? `Operating area ${d.operating.toFixed(0)} m² (assumed ${pct(input.officeRatio)}% of floor area) is over ${USE_RULES.officeMaxArea.toLocaleString()} m²: not permitted in Y.6 on any road`
        : byStation
          ? `Operating area ${d.operating.toFixed(0)} m² (assumed ${pct(input.officeRatio)}% of floor area): ${transitText}, within ${USE_RULES.transitRadius} m of a station, so the ${band.road} m road condition does not apply`
          : ok
            ? `Operating area ${d.operating.toFixed(0)} m² (assumed ${pct(input.officeRatio)}% of floor area): ${band.road === 0 ? 'no road requirement' : `needs a ${band.road} m road, this one is ${W} m`}`
            : `Operating area ${d.operating.toFixed(0)} m² needs a ${band.road} m road or a station within ${USE_RULES.transitRadius} m; this road is assumed ${W} m${transitText ? ` and ${transitText}` : ''}`,
      group: 'zone',
    });
  }
  const countOk = !!d.parking && d.parking.provided >= d.parking.required;
  out.push({
    id: 'PARK_COUNT', title: 'Parking spaces', status: d.parking ? (countOk ? 'pass' : 'fail') : 'review', required: d.parkingRequired, actual: d.parking?.provided ?? 0, unit: 'spaces', source: PARKING.bmaSource,
    note: d.parking
      ? countOk ? `${d.parking.rows} surface row${d.parking.rows === 1 ? '' : 's'} hold${d.parking.rows === 1 ? 's' : ''} ${d.parking.provided} bays for ${d.parkingRequired} required (${d.parkingNote})`
                : `Only ${d.parking.provided} surface bays fit; ${d.parkingRequired} required (${d.parkingNote})`
      : `Capacity study: ${d.parkingRequired} spaces (${d.parkingNote}) need a parking structure or basement`,
    group: 'access',
  });
  const fifteen = d.parkingRequired >= PARKING.accessMinSpaces;
  out.push({
    id: 'PARK_ROAD', title: 'Parking access road width', status: fifteen ? (W >= PARKING.accessRoadWidth ? 'pass' : 'fail') : 'na', required: PARKING.accessRoadWidth, actual: W, unit: 'm', source: clause(PARKING.bmaSource, 'Clause 90'),
    note: fifteen ? `${d.parkingRequired} spaces is 15 or more: access must connect to a public road of at least 6 m` : 'Fewer than 15 spaces: no minimum road width', group: 'access',
  });
  out.push({
    id: 'DRIVE_JUNCTION', title: 'Driveway distance from junction', status: d.junctionDistance === null ? 'pass' : d.junctionDistance >= PARKING.junction ? 'pass' : 'review',
    required: PARKING.junction, actual: d.junctionDistance === null ? undefined : Math.round(d.junctionDistance), unit: 'm', source: clause(PARKING.bmaSource, 'Clause 89'),
    note: d.junctionDistance === null ? 'No other street joins the frontage within 100 m of the driveway'
      : d.junctionDistance >= PARKING.junction ? `Nearest side street centreline is ${d.junctionDistance.toFixed(0)} m away`
      : `Side street centreline is ${d.junctionDistance.toFixed(0)} m away; the rule measures 20 m from the junction edge, which the map does not show`,
    group: 'access',
  });
  if (input.use === 'condo') {
    const eia = d.units >= EIA.condoUnits || d.usableArea >= EIA.condoUsableArea;
    out.push({
      id: 'EIA', title: 'Environmental impact assessment', status: eia ? 'review' : 'pass', actual: d.units, unit: 'units', source: EIA.source,
      note: eia ? `80+ units or 4,000+ m² usable: an EIA is required (${d.units} units, ${d.usableArea.toFixed(0)} m² usable)` : `${d.units} units and ${d.usableArea.toFixed(0)} m² usable, below the 80-unit and 4,000 m² thresholds`, group: 'approval',
    });
  } else {
    out.push({ id: 'EIA', title: 'Environmental impact assessment', status: 'na', source: EIA.source, note: 'Office thresholds are not evaluated', group: 'approval' });
  }
  const minFloor = input.use === 'condo' ? FLOOR_MIN.condo : FLOOR_MIN.office;
  out.push({
    id: 'FLOOR_HEIGHT', title: 'Floor-to-floor height', status: input.floorHeight >= minFloor ? 'pass' : 'fail', required: minFloor, actual: input.floorHeight, unit: 'm', source: clause(SETBACK.openingsSource, 'Clause 22'),
    note: `Minimum room height ${minFloor} m for ${input.use === 'condo' ? 'housing' : 'offices'}`, group: 'zone',
  });
  return out;
}

interface Candidate {
  n: number;
  yard: number;
  extra: number;
  design: Design;
}

function buildCandidate(input: ScenarioInput, env: Envelope, n: number, yard: number, extra: number, region: MultiPoly, setbacks: ReturnType<typeof computeSetbacks>): Candidate | null {
  const { ring, frontEdge } = input.plot;
  const hf = input.floorHeight;
  const W = input.road.width;
  const kept = input.keptBuildings ?? [];
  if (kept.length) {
    // Ministerial Regulation No. 55, clause 48: keep the required distance from buildings that stay.
    const exclusion = keptExclusion(kept, n * hf, !!input.solidWalls);
    if (exclusion.length) region = difference(region, exclusion);
    if (!region.length) return null;
  }
  if (env.corner?.chamfer.length) {
    // Bangkok ordinance clause 51: nothing may be built in the cut at a street corner.
    region = difference(region, env.corner.chamfer);
    if (!region.length) return null;
  }
  const sFront = setbacks[frontEdge].applied;
  const sBase = Math.max(sFront, yard);
  const base = clipToFront(region, ring, frontEdge, sBase);
  const footprint = multiArea(base);
  if (footprint < 40) return null;
  if (multiArea(clipToFront(base, ring, frontEdge, sBase + 6)) < footprint * 0.5) return null;

  // Corner plot of two different widths: clause 46 measures height from the wider street only while the
  // building is 60 m or less along the narrower one; otherwise the nearest street governs (clause 44).
  const second = input.plot.secondStreet ?? null;
  let heightEdge = frontEdge;
  let heightWidth = W;
  let heightGap = input.road.gap;
  let usedWider = false;
  let narrowLength: number | null = null;
  if (second && env.corner && second.width !== W) {
    const widerIsSecond = second.width > W;
    const narrowEdge = widerIsSecond ? frontEdge : second.edge;
    const ext = extentAlong(roadFrame(ring, narrowEdge), base);
    narrowLength = ext.uMax - ext.uMin;
    const ok = narrowLength <= CORNER.maxLengthNarrow;
    usedWider = ok;
    heightEdge = ok ? (widerIsSecond ? second.edge : frontEdge) : widerIsSecond ? frontEdge : second.edge;
    heightWidth = ok ? Math.max(W, second.width) : Math.min(W, second.width);
    heightGap = heightEdge === frontEdge ? input.road.gap : 0;
  }
  const sHeight = heightEdge === frontEdge ? sBase : setbacks[heightEdge].applied;

  const plates: FloorPlate[] = [];
  for (let k = 1; k <= n; k++) {
    const minFront = Math.max(sHeight, floorMinFront(k, hf, heightWidth, heightGap));
    const poly = clipToFront(base, ring, heightEdge, minFront);
    const a = multiArea(poly);
    if (a < 40) break;
    plates.push({ k, top: k * hf, minFront, poly, area: a });
  }
  if (!plates.length) return null;
  let trimmed = false;
  while (plates.length && plates.reduce((s, p) => s + p.area, 0) > env.farMax + 1e-6) {
    const top = plates[plates.length - 1];
    const remaining = env.farMax - plates.slice(0, -1).reduce((s, p) => s + p.area, 0);
    if (remaining < 60) {
      plates.pop();
      continue;
    }
    let lo = 0;
    let hi = 60;
    let best: MultiPoly | null = null;
    for (let it = 0; it < 34; it++) {
      const mid = (lo + hi) / 2;
      const p = inflate(top.poly, -mid);
      if (multiArea(p) > remaining) lo = mid;
      else {
        hi = mid;
        best = p;
      }
    }
    if (!best || multiArea(best) < 60) {
      plates.pop();
      continue;
    }
    top.poly = best;
    top.area = multiArea(best);
    trimmed = true;
    break;
  }
  const floors = plates.length;
  const height = floors * hf;
  const gfa = plates.reduce((s, p) => s + p.area, 0);
  const open = env.keptFootprints.length ? multiArea(difference([{ outer: ring, holes: [] }], union(base, env.keptFootprints))) : env.plotArea - footprint;
  const req = parkingRequirement(input, gfa, height);
  const f = roadFrame(ring, frontEdge);
  const { uMin, uMax } = extentAlong(f, base);
  const driveU = (uMin + uMax) / 2;
  const half = PARKING.driveTwoWay / 2;

  let parking: Design['parking'] = null;
  let planting: MultiPoly = [];
  let plantingArea = 0;
  if (input.parking === 'surface') {
    const rows = yard >= 16 ? 2 : yard >= 11 ? 1 : 0;
    const bays: Ring[] = [];
    for (let r = 0; r < rows; r++) {
      const n0 = sBase - PARKING.bayLength - (PARKING.bayLength + PARKING.aisle) * r;
      for (let uu = uMin; uu + PARKING.bayWidth <= uMax + 1e-6; uu += PARKING.bayWidth) {
        if (r > 0 && uu + PARKING.bayWidth > driveU - half && uu < driveU + half) continue;
        const bay = rectInFrame(f, uu + 0.05, uu + PARKING.bayWidth - 0.05, n0 + 0.05, n0 + PARKING.bayLength - 0.05);
        if (!allPointsInside(bay, ring)) continue;
        if (env.keptFootprints.some((p) => pointInRing(bay[0], p.outer) || bay.some((v) => pointInRing(v, p.outer)))) continue;
        bays.push(bay);
      }
    }
    let pavedArea = 0;
    if (rows > 0) {
      pavedArea = (uMax - uMin) * PARKING.aisle + PARKING.driveTwoWay * Math.max(0, sBase - PARKING.bayLength - PARKING.aisle) + bays.length * PARKING.bayWidth * PARKING.bayLength;
      if (env.keptFootprints.length) {
        const circulation: MultiPoly = [
          { outer: rectInFrame(f, uMin, uMax, sBase - PARKING.bayLength - PARKING.aisle, sBase - PARKING.bayLength), holes: [] },
          { outer: rectInFrame(f, driveU - half, driveU + half, 0, sBase - PARKING.bayLength - PARKING.aisle), holes: [] },
        ];
        pavedArea -= multiArea(intersection(union([circulation[0]], [circulation[1]]), env.keptFootprints));
      }
    }
    plantingArea = Math.max(0, open - pavedArea);
    parking = { required: req.required, provided: bays.length, rows, bays, paved: [], pavedArea };
  }

  let junctionDistance: number | null = null;
  for (const j of input.road.junctions) {
    const [uj, nj] = f.toUN(j);
    if (Math.abs(nj) <= 25 && Math.abs(uj - driveU) <= 100) {
      const dist = Math.abs(uj - driveU);
      if (junctionDistance === null || dist < junctionDistance) junctionDistance = dist;
    }
  }
  const parkingNote = input.use === 'condo'
    ? `${req.perUse} for ${req.units} units (1 per ${input.unitSize >= 60 ? 'unit' : '2 units'})${req.perArea ? `, ${req.perArea} at 1 per 120 m²` : ''}`
    : `${req.perUse} at 1 per 60 m² of operating area${req.perArea ? `, ${req.perArea} at 1 per 120 m²` : ''}`;
  const design: Design = {
    id: `n${floors}-y${yard}-e${extra}`,
    label: '',
    summary: '',
    floors,
    height,
    floorHeight: hf,
    base,
    plates,
    gfa,
    footprint,
    open,
    openRatio: open / env.plotArea,
    osr: open / gfa,
    far: gfa / env.plotArea,
    planting,
    plantingArea,
    parking,
    parkingRequired: req.required,
    parkingNote,
    units: req.units,
    usableArea: req.usable,
    operating: req.operating,
    large: req.large,
    frontSetback: sBase,
    frontRequired: sFront,
    privateSetback: setbacks.find((s) => s.index !== frontEdge && s.type === 'private')?.applied ?? 0,
    junctionDistance,
    trimmedByFar: trimmed,
    separationRequired: kept.length ? Math.max(...kept.map((k) => requiredSeparation(n * hf, k.height, !!input.solidWalls))) : null,
    separationActual: kept.length ? minDistance(base, kept.map((k) => k.ring)) : null,
    regimeHeight: n * hf,
    heightEdge,
    heightWidth,
    heightGap,
    usedWider,
    narrowLength,
    checks: [],
    feasible: false,
    limiting: [],
  };
  return { n, yard, extra, design };
}

function finalizeLayout(input: ScenarioInput, d: Design, env: Envelope) {
  if (!d.parking || d.parking.rows === 0) return;
  const ring = input.plot.ring;
  const f = roadFrame(ring, input.plot.frontEdge);
  let uMin = Infinity;
  let uMax = -Infinity;
  for (const p of d.base) {
    for (const v of p.outer) {
      const [uu] = f.toUN(v);
      if (uu < uMin) uMin = uu;
      if (uu > uMax) uMax = uu;
    }
  }
  const sBase = d.frontSetback;
  const parts: MultiPoly = [
    { outer: rectInFrame(f, uMin, uMax, sBase - PARKING.bayLength - PARKING.aisle, sBase - PARKING.bayLength), holes: [] },
    { outer: rectInFrame(f, (uMin + uMax) / 2 - PARKING.driveTwoWay / 2, (uMin + uMax) / 2 + PARKING.driveTwoWay / 2, 0, sBase - PARKING.bayLength - PARKING.aisle), holes: [] },
  ];
  let paved: MultiPoly = [parts[0]];
  for (let k = 1; k < parts.length; k++) paved = union(paved, [parts[k]]);
  for (const bay of d.parking.bays) paved = union(paved, [{ outer: bay, holes: [] }]);
  paved = intersection(paved, [{ outer: ring, holes: [] }]);
  if (env.keptFootprints.length) paved = difference(paved, env.keptFootprints);
  d.parking.paved = paved;
  d.parking.pavedArea = multiArea(paved);
  const built = env.keptFootprints.length ? union(d.base, env.keptFootprints) : d.base;
  d.planting = difference(difference([{ outer: ring, holes: [] }], built), paved);
  d.plantingArea = multiArea(d.planting);
  d.checks = designChecks(input, d, env);
  d.feasible = d.checks.every((ch) => ch.status !== 'fail');
}

const distinct = (a: Design, b: Design) => a.floors !== b.floors || Math.abs(a.footprint / b.footprint - 1) > 0.15;
const fails = (d: Design) => d.checks.filter((c) => c.status === 'fail').length;

export function evaluateScenario(rawInput: ScenarioInput): ScenarioResult {
  const ring = ensureCCW(rawInput.plot.ring);
  const input: ScenarioInput = { ...rawInput, plot: { ...rawInput.plot, ring } };
  const envelope = computeEnvelope(input);
  const messages: string[] = [];
  // The plan waives its road-width conditions for large condominiums and offices within 500 m of a rapid-transit station.
  const transit = input.transit ?? null;
  const nearTransit = !!transit && transit.distance <= USE_RULES.transitRadius;
  const checks: RuleResult[] = [
    { id: 'ZONE', title: 'Plot inside the Y.6-7 area', status: 'pass', source: ZONE.source, note: `The one zone this tool covers, traced from the published plan map (boundary accurate to about 16 m). FAR ${ZONE.far}:1 and open space ${ZONE.osr * 100}% of floor area.`, group: 'zone' },
    {
      id: 'TRANSIT',
      title: 'Rapid-transit station',
      status: nearTransit ? 'info' : 'na',
      actual: transit ? Math.round(transit.distance) : undefined,
      unit: 'm',
      group: 'zone',
      source: USE_RULES.source,
      note: !transit
        ? 'No open rapid-transit station within 1 km of the plot, so the road-width conditions apply in full'
        : nearTransit
          ? `${transit.station} (${transit.line}) is ${Math.round(transit.distance)} m from the plot, within ${USE_RULES.transitRadius} m: condominiums over 10,000 m² and offices over 1,000 m² do not need a wide road`
          : `${transit.station} (${transit.line}) is ${Math.round(transit.distance)} m from the plot, over ${USE_RULES.transitRadius} m, so the road-width conditions apply`,
    },
    {
      id: 'ROAD_WIDTH', title: 'Road width', status: input.road.widthSource === 'user' ? 'info' : 'review', actual: input.road.width, unit: 'm',
      note: input.road.widthSource === 'imagery' ? 'Estimated from satellite imagery; the legal right-of-way is not confirmed' : input.road.widthSource === 'user' ? 'Set by user' : 'Assumed; confirm the legal right-of-way', group: 'access',
    },
  ];
  if (input.keptBuildings.length) {
    checks.push({
      id: 'KEPT_HEIGHTS',
      title: 'Kept buildings',
      status: 'review',
      group: 'space',
      source: SEPARATION_SOURCE,
      note: `${input.keptBuildings.length} building${input.keptBuildings.length === 1 ? '' : 's'} kept. Heights are estimated from footprint size; a kept building over 9 m needs more distance.`,
    });
  }
  if (envelope.buildableArea < 20) {
    messages.push('Setbacks leave no buildable footprint on this plot.');
    return { input, envelope, designs: [], checks, messages };
  }
  const yards = input.parking === 'surface' ? [0, 11, 16, 21, 26, 31] : [0, 3];
  const extras = input.use === 'office' ? [0, 1.5, 3, 4.5, 7.5, 12, 18] : [0, 1.5, 3, 4.5];
  const regions = new Map<string, { region: MultiPoly; setbacks: ReturnType<typeof computeSetbacks> }>();
  const candidates: Candidate[] = [];
  for (let n = 1; n <= envelope.regime.floors; n++) {
    const setbacks = computeSetbacks(input, n * input.floorHeight);
    for (const extra of extras) {
      // Every edge's distance belongs in the key: which ones change with height differs between corner and plain plots.
      const key = `${setbacks.map((s) => s.applied).join('|')}|${extra}`;
      let entry = regions.get(key);
      if (!entry) {
        entry = {
          region: insetWith(ring, setbacks.map((s, i) => (i === input.plot.frontEdge ? s.applied : s.applied + extra))),
          setbacks,
        };
        regions.set(key, entry);
      }
      for (const yard of yards) {
        const c = buildCandidate(input, envelope, n, yard, extra, entry.region, setbacks);
        if (c) candidates.push(c);
      }
    }
  }
  const seen = new Set<string>();
  const unique = candidates.filter((c) => {
    const key = `${c.design.floors}|${c.design.footprint.toFixed(0)}|${c.design.parking?.provided ?? -1}|${c.design.gfa.toFixed(0)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const c of unique) {
    c.design.checks = designChecks(input, c.design, envelope);
    c.design.feasible = c.design.checks.every((ch) => ch.status !== 'fail');
    c.design.limiting = c.design.checks.filter((ch) => ch.status === 'fail').map((ch) => ch.title);
  }
  const feasible = unique.filter((c) => c.design.feasible).sort((x, y) => y.design.gfa - x.design.gfa || x.yard - y.yard || x.extra - y.extra);
  const passingMax = feasible.length ? Math.max(...feasible.map((c) => c.design.floors)) : 0;
  // The user's ceiling on floors, if any. The search itself runs to the rule cap, so the messages can say what the rules allow.
  const limit = input.maxFloors && input.maxFloors >= 1 ? Math.min(Math.floor(input.maxFloors), envelope.regime.floors) : envelope.regime.floors;
  const limited = limit < envelope.regime.floors;
  const floorsWord = (n: number) => `${n} floor${n === 1 ? '' : 's'}`;
  const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? 'nothing'));
  const atHeight = (n: number) => feasible.filter((c) => c.design.floors === n);
  // Scheme B: a second layout at the same height or a lower one, never with less than half of Scheme A's floor area.
  const second = (a: Candidate, pool: Candidate[], preferSameHeight: boolean): Candidate | undefined => {
    const enough = (c: Candidate) => c !== a && c.design.gfa >= 0.5 * a.design.gfa;
    const same = pool.filter((c) => enough(c) && c.design.floors === a.design.floors && distinct(c.design, a.design)).sort((x, y) => y.design.openRatio - x.design.openRatio || (y.design.parking?.provided ?? 0) - (x.design.parking?.provided ?? 0) || y.design.gfa - x.design.gfa);
    if (preferSameHeight && same.length) return same[0];
    const half = pool.filter(enough);
    const multiStorey = half.filter((c) => c.design.floors >= 2);
    const lower = [...(multiStorey.length ? multiStorey : half)].sort((x, y) => x.design.floors - y.design.floors || y.design.gfa - x.design.gfa);
    return lower.find((c) => distinct(c.design, a.design)) ?? pool.find((c) => c !== a);
  };
  let pickA: Candidate | undefined;
  let pickB: Candidate | undefined;
  if (limited) {
    // With a ceiling the user has a height in mind: lead with the most floor area at that height, or at the tallest one that passes.
    let target = Math.min(limit, passingMax);
    let pool = atHeight(target);
    while (!pool.length && target > 1) pool = atHeight(--target);
    if (pool.length) {
      pickA = pool[0];
      pickB = second(pickA, feasible.filter((c) => c.design.floors <= target), true);
      if (target < limit) {
        const closest = unique.filter((c) => c.design.floors === limit).sort((a, b) => fails(a.design) - fails(b.design) || b.design.gfa - a.design.gfa)[0];
        messages.push(`No scheme with ${floorsWord(limit)} passes every checked rule; the tallest that does has ${floorsWord(target)}.${closest ? ` The closest scheme with ${floorsWord(limit)} fails on ${list(closest.design.limiting)}.` : ''}`);
      } else if (passingMax > limit) {
        messages.push(`Limited to ${floorsWord(limit)} by your setting. The rules alone would allow up to ${floorsWord(passingMax)}.`);
      }
    }
  }
  if (!pickA && !limited && feasible.length) {
    pickA = feasible[0];
    pickB = second(pickA, feasible, false);
    if (passingMax < envelope.regime.floors) messages.push(`The tallest scheme that passes every checked rule has ${floorsWord(passingMax)}; the geometric envelope allows ${envelope.regime.floors}.`);
  }
  if (!pickA) {
    const pool = unique.filter((c) => c.design.floors <= limit);
    const ranked = [...(pool.length ? pool : unique)].sort((a, b) => fails(a.design) - fails(b.design) || b.design.gfa - a.design.gfa);
    pickA = ranked[0];
    pickB = ranked.find((c) => distinct(c.design, pickA!.design)) ?? ranked[1];
    messages.push(unique.length ? (limited ? `No scheme with ${floorsWord(limit)} or fewer satisfies every checked rule on this plot. The closest options are shown with their failing checks.` : 'No scheme satisfies every checked rule on this plot. The closest options are shown with their failing checks.') : 'After the setbacks less than 6 m of depth is left behind the front line, too little for a building and its parking.');
  }
  const designs: Design[] = [];
  if (pickA) {
    pickA.design.id = 'A';
    pickA.design.label = pickA.design.feasible ? (limited ? `Scheme A · most floor area at ${floorsWord(pickA.design.floors)}` : 'Scheme A · most floor area') : 'Scheme A · closest fit';
    designs.push(pickA.design);
  }
  if (pickB && pickB !== pickA) {
    pickB.design.id = 'B';
    pickB.design.label = pickB.design.feasible
      ? pickB.design.floors < (pickA?.design.floors ?? 0)
        ? pickB.design.openRatio > (pickA?.design.openRatio ?? 0)
          ? 'Scheme B · lower, more open'
          : 'Scheme B · lower, larger footprint'
        : pickB.design.openRatio > (pickA?.design.openRatio ?? 0)
          ? 'Scheme B · same height, more open'
          : 'Scheme B · alternative massing'
      : 'Scheme B · closest fit';
    designs.push(pickB.design);
  }
  for (const d of designs) finalizeLayout(input, d, envelope);
  for (const d of designs) {
    if (d.feasible) {
      const binding: string[] = [];
      if (d.gfa / envelope.farMax > 0.995) binding.push('FAR');
      if (d.parking && d.parking.provided === d.parking.required) binding.push('Parking count');
      if (d.parking && d.plantingArea < ZONE.permeable * d.open * 1.05) binding.push('Permeable planting');
      if (d.openRatio < (input.use === 'condo' ? OPEN_SPACE.residentialLand : OPEN_SPACE.nonResidentialLand) * 1.02) binding.push('Open space');
      if (!binding.length && d.parking) binding.push('Parking layout');
      d.limiting = binding;
    }
    d.summary = `${d.floors} floor${d.floors === 1 ? '' : 's'}, ${d.gfa.toFixed(0)} m²${d.parking ? `, ${d.parking.provided} of ${d.parkingRequired} parking spaces on the surface` : `, ${d.parkingRequired} parking spaces need a structure`}`;
  }
  return { input, envelope, designs, checks, messages };
}

export { computeEnvelope, buildableRegion };
