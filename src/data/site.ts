export const SITE = {
  area: 'Ram Inthra, Khan Na Yao, Bangkok 10230',
  road: 'Soi Ram Inthra 62',
  zone: 'Y.6-7',
};

export const DEMO_PLOT_LONLAT: [number, number][] = [
  [100.66590869, 13.823024],
  [100.66616488, 13.82306103],
  [100.6661121, 13.82340974],
  [100.66604502, 13.82348227],
  [100.66584373, 13.82345318],
];

export const DEMO_CENTER: [number, number] = [100.6660422, 13.82325];

export const ROAD = {
  name: 'Soi Ram Inthra 62',
  width: 8,
  widthSource: 'assumed' as const,
};

/** Office plot at the east tip of the zone, 496 m from the Outer Ring Road-Ram Inthra monorail station (MRT Pink Line). */
export const TRANSIT_PLOT_LONLAT: [number, number][] = [
  [100.6723986, 13.8239291],
  [100.6726012, 13.8239096],
  [100.6726266, 13.8241616],
  [100.6724241, 13.8241811],
];

/** Condominium plot between Soi Nawamin 74 and Khlong Khru, which runs along its back edge. */
export const CANAL_PLOT_LONLAT: [number, number][] = [
  [100.6727202, 13.8185397],
  [100.6728341, 13.8182564],
  [100.6731123, 13.8183554],
  [100.6729984, 13.8186387],
];

export type PresetKind = 'demo' | 'lshape' | 'narrow' | 'office' | 'corner' | 'transit' | 'canal';
