export type Pt = [number, number];
export type Ring = Pt[];
export interface Poly {
  outer: Ring;
  holes: Ring[];
}
export type MultiPoly = Poly[];

export type Use = 'condo' | 'office';
export type ParkingStrategy = 'surface' | 'capacity';

export interface Frame {
  lon0: number;
  lat0: number;
  kx: number;
  ky: number;
}

export interface SecondStreet {
  edge: number;
  name: string;
  width: number;
  widthSource: RoadWidthSource;
}

/** A plot edge that fronts a public canal. Ministerial Regulation No. 55, clause 42, sets its setback. */
export interface CanalSide {
  edge: number;
  name: string;
  width: number;
  widthSource: RoadWidthSource;
  gap: number;
}

export interface PlotInput {
  ring: Ring;
  frontEdge: number;
  frame: Frame;
  secondStreet?: SecondStreet | null;
  canals?: CanalSide[];
}

export interface Street {
  id: number;
  name: string;
  cls: string;
  halfWidth: number;
  g: Ring;
}

export interface ZoneReport {
  outside: MultiPoly;
  outsideArea: number;
  centroidInside: boolean;
}

export interface Conflict {
  kind: 'road' | 'canal';
  id: number;
  name: string;
  cls: string;
  depth: number;
  area: number;
  poly: MultiPoly;
  centerlineInside: boolean;
}

export interface KeptBuilding {
  id: number;
  ring: Ring;
  height: number;
  areaInside: number;
}

export type RoadWidthSource = 'assumed' | 'mapped' | 'imagery' | 'user';

export interface RoadInput {
  width: number;
  gap: number;
  widthSource: RoadWidthSource;
  junctions: Pt[];
}

/** The nearest open rapid-transit station, as the crow flies from the plot. */
export interface TransitAccess {
  station: string;
  line: string;
  distance: number;
}

export interface ScenarioInput {
  plot: PlotInput;
  road: RoadInput;
  transit?: TransitAccess | null;
  /** A ceiling on floors set by the user; absent, null or at/above the rule cap means automatic. */
  maxFloors?: number | null;
  use: Use;
  floorHeight: number;
  parking: ParkingStrategy;
  unitSize: number;
  efficiency: number;
  officeRatio: number;
  keptBuildings: KeptBuilding[];
  solidWalls: boolean;
  clearedCount?: number;
  clearedArea?: number;
}

export type RuleStatus = 'pass' | 'fail' | 'review' | 'info' | 'na';
export type RuleGroup = 'zone' | 'area' | 'space' | 'access' | 'approval';

export interface RuleSource {
  doc: string;
  clause: string;
  url?: string;
}

export interface RuleResult {
  id: string;
  title: string;
  status: RuleStatus;
  required?: number;
  actual?: number;
  unit?: string;
  source?: RuleSource;
  note?: string;
  group: RuleGroup;
}

export interface EdgeSetback {
  index: number;
  type: 'road' | 'private' | 'canal';
  distances: { rule: string; value: number }[];
  applied: number;
}

export interface FloorPlate {
  k: number;
  top: number;
  minFront: number;
  poly: MultiPoly;
  area: number;
}

export interface Envelope {
  plotArea: number;
  perimeter: number;
  setbacks: EdgeSetback[];
  buildable: MultiPoly;
  buildableArea: number;
  maxFootprint: number;
  floors: FloorPlate[];
  geometricCapacity: number;
  farMax: number;
  budget: number;
  heightPlane: { width: number; gap: number; frontEdge: number; cap: number; streetName: string; wider: boolean };
  second: { edge: number; name: string; width: number; applied: number } | null;
  corner: { vertex: number; angle: number; chamfer: MultiPoly; legs: [number, number] } | null;
  throughLot: boolean;
  keptFootprints: MultiPoly;
  keptFootprintArea: number;
  exclusion: MultiPoly;
  regime: { floors: number; height: number; highRise: boolean; large: boolean };
}

export interface ParkingLayout {
  required: number;
  provided: number;
  rows: number;
  bays: Ring[];
  paved: MultiPoly;
  pavedArea: number;
}

export interface Design {
  id: string;
  label: string;
  summary: string;
  floors: number;
  height: number;
  floorHeight: number;
  base: MultiPoly;
  plates: FloorPlate[];
  gfa: number;
  footprint: number;
  open: number;
  openRatio: number;
  osr: number;
  far: number;
  planting: MultiPoly;
  plantingArea: number;
  parking: ParkingLayout | null;
  parkingRequired: number;
  parkingNote: string;
  units: number;
  usableArea: number;
  operating: number;
  large: boolean;
  frontSetback: number;
  frontRequired: number;
  privateSetback: number;
  junctionDistance: number | null;
  trimmedByFar: boolean;
  separationRequired: number | null;
  separationActual: number | null;
  regimeHeight: number;
  heightEdge: number;
  heightWidth: number;
  heightGap: number;
  usedWider: boolean;
  narrowLength: number | null;
  checks: RuleResult[];
  feasible: boolean;
  limiting: string[];
}

export interface ScenarioResult {
  input: ScenarioInput;
  envelope: Envelope;
  designs: Design[];
  checks: RuleResult[];
  messages: string[];
}
