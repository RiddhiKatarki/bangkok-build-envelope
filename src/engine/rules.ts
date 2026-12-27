import type { RuleSource } from './types';

const ASA = 'https://download.asa.or.th/03media/04law';

export const SOURCES = {
  plan: { doc: 'Bangkok Comprehensive Plan B.E. 2556 (2013)', clause: 'Clause 13, Y.6', url: `${ASA}/cpa/mr56-bma.pdf` },
  planAmend: { doc: 'Bangkok Comprehensive Plan amendment B.E. 2569 (2026)', clause: 'Section 5', url: `${ASA}/cpa/bb69-bma.pdf` },
  bma: { doc: 'Bangkok Building Control Ordinance B.E. 2544 (2001)', clause: '', url: `${ASA}/cba/bb/bb44-03.pdf` },
  mr55: { doc: 'Ministerial Regulation No. 55 B.E. 2543 (2000), as amended', clause: '', url: `${ASA}/cba/mr/mr43-55-upd68(bm).pdf` },
  mr33: { doc: 'Ministerial Regulation No. 33 B.E. 2535 (1992), as amended', clause: '', url: `${ASA}/cba/mr/mr35-33-upd69.pdf` },
  mr7: { doc: 'Ministerial Regulation No. 7 B.E. 2517 (1974), as amended', clause: '', url: `${ASA}/cba/mr/mr17-07-upd64.pdf` },
  eia: { doc: 'ONEP notification on EIA-required projects B.E. 2566, as amended B.E. 2568', clause: 'Item 31 (multi-family residential)', url: `${ASA}/fubr/b5_eqma66-68t.pdf` },
} satisfies Record<string, RuleSource>;

const withClause = (s: RuleSource, clause: string): RuleSource => ({ ...s, clause });

export const ZONE = {
  code: 'Y.6',
  subarea: 'Y.6-7',
  name: 'Medium-density residential',
  far: 4.5,
  osr: 0.065,
  permeable: 0.5,
  source: SOURCES.plan,
};

export const OPEN_SPACE = {
  residentialLand: 0.3,
  nonResidentialLand: 0.1,
  residentialPlate: 0.3,
  nonResidentialPlate: 0.1,
  landSource: withClause(SOURCES.bma, 'Clause 52(1)-(2)'),
  plateSource: withClause(SOURCES.mr55, 'Clause 33(1)-(2)'),
};

export const CLASS = {
  largeArea: 2000,
  largeHeight: 15,
  largeHeightArea: 1000,
  highRiseHeight: 23,
  extraLargeArea: 10000,
  largeSource: withClause(SOURCES.mr55, 'Clause 1'),
  highRiseSource: withClause(SOURCES.mr33, 'Clause 1'),
};

export const SETBACK = {
  road: (w: number): { kind: 'centreline' | 'boundary'; d: number } =>
    w < 10 ? { kind: 'centreline', d: 6 } : w <= 20 ? { kind: 'boundary', d: 0.1 * w } : { kind: 'boundary', d: 2 },
  roadSource: withClause(SOURCES.mr55, 'Clause 41'),
  roadBmaSource: withClause(SOURCES.bma, 'Clause 50'),
  clearance: (h: number): number => (h <= 15 ? 1 : 2),
  clearanceSource: withClause(SOURCES.bma, 'Clause 55'),
  openings: (h: number): number => (h <= 9 ? 2 : h < CLASS.highRiseHeight ? 3 : 6),
  openingsSource: withClause(SOURCES.mr55, 'Clause 50'),
  heightSource: withClause(SOURCES.mr55, 'Clause 44'),
  heightBmaSource: withClause(SOURCES.bma, 'Clause 49'),
};

export const CANAL = {
  /** Ministerial Regulation No. 55, clause 42: 3 m from a canal under 10 m wide, 6 m from a wider one. */
  wide: 10,
  setback: (w: number): number => (w < 10 ? 3 : 6),
  source: withClause(SOURCES.mr55, 'Clause 42'),
  /** Canals are mapped as centrelines without a width; this is assumed until the user sets one. */
  assumedWidth: 10,
};

export const USE_RULES = {
  condoMaxArea: 10000,
  condoRoadWidth: 30,
  officeBands: [
    { max: 1000, road: 0 },
    { max: 2000, road: 16 },
    { max: 5000, road: 30 },
  ],
  /** Larger offices are not on the Y.6 list at all, whatever the road or the station. */
  officeMaxArea: 5000,
  transitRadius: 500,
  source: withClause(SOURCES.plan, 'Clause 13, items 11 and 13'),
};

export const PARKING = {
  perArea: 120,
  officePerArea: 60,
  officeMinArea: 300,
  bayWidth: 2.5,
  bayLength: 5,
  aisle: 6,
  accessRoadWidth: 6,
  accessMinSpaces: 15,
  driveTwoWay: 6,
  driveOneWay: 3.5,
  junction: 20,
  bmaSource: withClause(SOURCES.bma, 'Clauses 83-90'),
  mrSource: withClause(SOURCES.mr7, 'Clauses 2-3'),
};

export const EIA = {
  condoUnits: 80,
  condoUsableArea: 4000,
  source: SOURCES.eia,
};

export const FLOOR_MIN = { condo: 2.6, office: 3.0 };

export const CORNER = {
  /** Ministerial Regulation No. 55, clauses 45-46: height from the wider of two streets. */
  maxLengthNarrow: 60,
  throughMaxDistance: 60,
  heightSource: withClause(SOURCES.mr55, 'Clauses 45-46'),
  /** Bangkok ordinance clause 51: the corner must be cut; nothing may be built in the cut. */
  chamferLeg: 4,
  maxCornerAngle: 135,
  minStreetWidth: 3,
  cutSource: withClause(SOURCES.bma, 'Clause 51'),
};

export const HEIGHT = {
  factor: 2,
  /** The most floors that stay below the high-rise threshold at a given floor-to-floor height. */
  maxFloors: (floorHeight: number): number => Math.max(1, Math.floor((CLASS.highRiseHeight - 0.01) / floorHeight)),
};
