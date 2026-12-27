# Bangkok Build Envelope · Zone Y.6

A browser tool that shows what can be built on a Bangkok plot: the rules that apply, the 3D space the building may fill, and concept schemes with pass/fail checklists.

**Live:** https://riddhikatarki.github.io/bangkok-build-envelope/

## Run

```bash
npm ci
npm run dev        # local dev server
npm test           # engine tests (vitest)
npm run typecheck
npm run build      # production build in dist/
```

`scripts/smoke.mjs` loads the built app in headless Chromium, drives the controls and fails on any page error. It runs in GitHub Actions on every push (`.github/workflows/pages.yml`) before the site is deployed.

`scripts/fetch-context.mjs` regenerates `src/data/context.json` (buildings, streets, canals, junctions around the demo site). It needs `npm i --no-save @duckdb/node-api`; the generated file is committed so normal installs do not need DuckDB.

## How the allowed space is calculated

All geometry runs in a local metre grid. The engine is pure TypeScript (`src/engine/`) and uses Clipper2 (WebAssembly) for polygon offsets and booleans.

1. **Measure the land.** Plot area from the polygon (shoelace).
2. **Label the edges.** One edge is the road frontage; the rest are private boundaries.
3. **Find each setback.** For every edge, collect the rules that apply and take the largest:
   road under 10 m: 6 m from the centreline; 10–20 m: 10% of the width from the boundary; over 20 m: 2 m.
   Private walls with openings: 2 m up to 9 m tall, 3 m from 9 to 23 m. Surrounding clearance: 1 m up to 15 m, 2 m above.
4. **Cut the strips off.** Each edge is offset inward by its own distance (not scaled), so angled and concave plots keep true perpendicular distances.
5. **Coverage cap.** Housing must leave 30% of the land open, other uses 10%.
6. **Height at every point.** Height ≤ 2 × horizontal distance to the opposite road boundary, so the limit rises 2 m for every metre back from the road.
7. **Slice into floors.** Floor *k* with top at *z* may only sit where the limit reaches *z*, so upper floors step back from the road.
8. **Floor-area budget.** FAR 4.5:1, and open space ≥ 6.5% of floor area. The envelope is capped below 23 m (the high-rise threshold).

Buildings inside a drawn plot are shown marked for clearance (red, hatched, with a count and area on the map). Click one to keep it instead: the new building then has to keep the clause 48 distance from it, its footprint counts against open space, and the checklist gains a "Distance to kept buildings" row. All start as cleared.

A second street touching another edge is detected automatically (with an override in the Frontage panel): each street gets its own setback, the corner is cut, and height comes from the wider street.

Plots are drawn by clicking corners, and reshaped by dragging corners, right-clicking to remove one, or adding one by dragging the small + mark at an edge's midpoint (double-clicking is deliberately inert, so the zoom reflex cannot add corners by accident). When a plot is drawn, corners within 4 m of a street boundary snap to it. Each street and canal is buffered to a typical width for its street class and intersected with the plot (the road width you set only drives the rules, never the plot); anything beyond a 1.5 m tolerance blocks the calculation, paints the overlap red, and offers a one-click repair that projects the front corners onto the street boundary. The frontage is chosen automatically as the edge closest to and parallel with a street.

Scheme generation then searches floor counts, front-yard depths and side margins. Each candidate gets a surface parking layout (2.5 × 5 m bays, 6 m aisle) and is checked independently by the rule evaluator. Two distinct passing schemes are shown; if none pass, the closest are shown with their failing checks.

## Rules applied (demo site: Y.6-7, Soi Ram Inthra 62, Khan Na Yao)

| Rule | Value | Source |
|---|---|---|
| FAR | 4.5:1 | Bangkok Comprehensive Plan B.E. 2556, clause 13 |
| Zoning open space | ≥ 6.5% of floor area, half of it permeable | same |
| Open space, land | 30% housing / 10% other | Bangkok Building Control Ordinance B.E. 2544, clause 52 |
| Open space, plate | 30% of largest floor plate (housing) | Ministerial Regulation No. 55, clause 33 |
| Road setback | see above | MR55 clause 41, BMA ordinance clause 50 |
| Private boundary | see above | MR55 clause 50, BMA clause 55 |
| Height plane | 2 × distance to opposite road boundary | MR55 clause 44, BMA clause 49 |
| High-rise | ≥ 23 m: MR33 applies (not evaluated) | MR33 |
| Condominium in Y.6 | up to 10,000 m² on any road | Plan clause 13 |
| Office in Y.6 | 1,000 m² operating area; 2,000 m² needs a 16 m road; 5,000 m² needs 30 m | Plan clause 13 |
| Parking | 1 per unit, 1 per 60 m² office, 1 per 120 m² for large buildings; 15+ spaces need a 6 m access road; driveway 20 m from junctions | BMA clauses 83–90, MR7 |
| Corner plot, height | Streets of different widths: height measured from the wider street while the building is 60 m or less along the narrower one (through lots, clause 45, are detected and flagged but not evaluated) | MR55 clauses 45-46 |
| Corner plot, cut | Corner under 135°: cut back 4 m along each street, nothing built in the cut | BMA clause 51 |
| Buildings on one plot | Walls with openings: 4 m (both up to 9 m), 5 m (one up to 9 m), 6 m (both 9–23 m). Solid wall: 2 / 3 m (new up to 15 m), 2.5 / 3.5 m (new 15–23 m), with a 1.8 m solid parapet | MR55 clause 48 |
| EIA | 80+ units or 4,000 m² usable | ONEP notification B.E. 2566, item 31 |

Every checklist row links to the Thai source document (hosted by the Association of Siamese Architects).

## Site data

- **Buildings:** Overture Maps release 2026-12-16, buildings theme (Google Open Buildings, Microsoft ML Buildings, OpenStreetMap), 650 m around the site, overlapping footprints merged at build time (2,761 buildings).
- **Heights:** estimated from footprint size and type. No open dataset has heights for this area (0 of 3,014 source rows).
- **Streets, canals, land use, junctions:** © OpenStreetMap contributors, extracted once into `context.json`.
- **Map:** MapLibre GL JS with our own style; optional satellite view from Esri World Imagery (attribution shown; a production deployment would need a licensed imagery provider).

## The covered zone

The tool covers one zone: the **Y.6-7** area of medium-density residential land that contains the demo site. Its outline is traced from the published plan map by `scripts/fetch-zone.mjs` into `src/data/zone.json` and shaded on the map. The plan uses one orange for Y.4, Y.5 and Y.6, so the area was taken as the orange region containing the site, which carries the single label ย.6-7; its boundary is accurate to about 16 m (the map's pixel size). A plot is only evaluated when it sits entirely inside the area (with a 16 m tolerance): finishing an outline outside it is refused, and dragging a corner past the line blocks the plot with a message.

## Limitations

- Concept-stage only. Not a permit review. Fire, structural, sanitation and room-layout rules are not evaluated.
- High-rise (≥ 23 m) and extra-large (≥ 10,000 m²) regimes are flagged, not evaluated.
- The demo outline is a hypothetical plot over real land; it is not a registered parcel.
- Road width is an assumption (8 m) unless the user changes it; the legal right-of-way is not in the data.
- Office operating area and residential unit counts are derived from assumed ratios the user can change.
- Only the Y.6-7 area around the demo site is covered; other Y.6 sub-areas have their own permitted-use lists and are not evaluated.
- Street and building data covers about 650 m around the demo site; the junction list covers Soi Ram Inthra 62 only.
