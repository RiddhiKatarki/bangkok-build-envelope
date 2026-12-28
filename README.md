# Plotform

A 3D mapper for what can be built on a plot. Draw a plot in Bangkok's Y.6-7 zone and see the rules that apply, the 3D space the building may fill, and concept schemes with pass/fail checklists.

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

`scripts/fetch-context.mjs` regenerates `src/data/context.json`: buildings, streets, canals, land use, every street junction and the open rapid-transit stations over the whole covered zone plus 150 m. It needs `npm i --no-save @duckdb/node-api` and reads stations from Overpass (falling back to the OpenStreetMap extract); the generated file is committed so normal installs do not need either.

## How the allowed space is calculated

All geometry runs in a local metre grid. The engine is pure TypeScript (`src/engine/`) and uses Clipper2 (WebAssembly) for polygon offsets and booleans.

1. **Measure the land.** Plot area from the polygon (shoelace).
2. **Label the edges.** One edge is the road frontage; the rest are private boundaries.
3. **Find each setback.** For every edge, collect the rules that apply and take the largest:
   road under 10 m: 6 m from the centreline; 10–20 m: 10% of the width from the boundary; over 20 m: 2 m.
   Private walls with openings: 2 m up to 9 m tall, 3 m from 9 to 23 m. Surrounding clearance: 1 m up to 15 m, 2 m above.
   A plot edge along a public canal: 3 m from the bank of a canal under 10 m wide, 6 m from a wider one. Parking areas, fences and drains may stay in the strip.
4. **Cut the strips off.** Each edge is offset inward by its own distance (not scaled), so angled and concave plots keep true perpendicular distances.
5. **Coverage cap.** Housing must leave 30% of the land open, other uses 10%.
6. **Height at every point.** Height ≤ 2 × horizontal distance to the opposite road boundary, so the limit rises 2 m for every metre back from the road.
7. **Slice into floors.** Floor *k* with top at *z* may only sit where the limit reaches *z*, so upper floors step back from the road.
8. **Floor-area budget.** FAR 4.5:1, and open space ≥ 6.5% of floor area. The envelope is capped below 23 m (the high-rise threshold).

A label on the map, under the clearance count, states the selected scheme's floor count and height, and follows the scheme card you pick.

The selected scheme is drawn slightly translucent by default, so the buildings marked for clearance and its neighbours stay visible through it. The "Solid scheme" chip on the map draws it like an architect's massing model instead: light opaque walls, a thin dark line at the top of every floor, and no orange envelope volume over it (its dashed outline stays on the ground). It is drawn above the ground markings, so plot outlines and parking lines no longer run across its roof, and whatever stands inside its footprint is hidden, as a real wall would hide it. Scheme B, shown only in compare mode, stays translucent.

The **360°** button gives the map the whole window and turns the camera around the plot on its own, one revolution in 45 s. The framing is solved for MapLibre's camera so the plot, its height and a ring of its surroundings stay on screen from every side. Dragging turns and tilts the view by hand, and the wheel or a pinch changes the distance; the turn waits while you do and resumes three seconds after. Pause holds it; Esc or Exit brings the panels back and eases the camera to where it was. The view is for looking: the plot's handles, the keep-or-clear click on a building and the frontage click are off inside it.

Buildings inside a drawn plot are shown marked for clearance (red, hatched, with a count and area on the map). Click one to keep it instead: the new building then has to keep the clause 48 distance from it, its footprint counts against open space, and the checklist gains a "Distance to kept buildings" row. All start as cleared.

A second street touching another edge is detected automatically (with an override in the Frontage panel): each street gets its own setback, the corner is cut, and height comes from the wider street. A canal along another edge is detected the same way and gets its own strip. Canals are mapped as lines without a width, so 10 m is assumed (the 6 m rule) until you set the width in the Canal panel; under 10 m the rule drops to 3 m. The `Canal-side plot` preset shows it between Soi Nawamin 74 and Khlong Khru.

The plan waives its road-width conditions for condominiums over 10,000 m² and for offices over 1,000 m² when the plot is within 500 m of a rapid-transit station. Open stations come from OpenStreetMap; two are near this zone, both on the MRT Pink Line. The distance is the straight line from the station to the nearest point of the plot, shown in the Frontage panel and as the first checklist row. Only the east tip of the zone is within 500 m of one, and the `Office by the station` preset sits there: its 1,700 m² of office need a 16 m road, which its 7 m soi is not, and pass on the station. Offices over 5,000 m² of operating area are not permitted in Y.6 at all, whatever the road.

Plots are drawn by clicking corners, with a right-click or Backspace taking back the last one. They are reshaped by dragging corners, right-clicking a corner to remove it (or clicking it and pressing Delete; a plot keeps three corners), or adding one by dragging the small + mark at an edge's midpoint (double-clicking is deliberately inert, so the zoom reflex cannot add corners by accident). The handles are page elements drawn above the 3D buildings, so a corner behind the scheme stays visible, and their presses never reach the map: no drag of a corner pans or rotates the view. When a plot is drawn, corners within 4 m of a street boundary snap to it. Each street and canal is buffered to a typical width for its street class and intersected with the plot (the road width you set only drives the rules, never the plot); anything beyond a 1.5 m tolerance blocks the calculation, paints the overlap red, and offers a one-click repair that projects the front corners onto the street boundary. The frontage is chosen automatically as the edge closest to and parallel with a street.

Plots can be saved: name the current plot in the input panel and press Save, and it is kept in that browser with its frontage, road width, building type, options and kept buildings, so it opens later with the same result. Saved plots other than the current one are outlined on the map with their names (the "Saved plots" chip hides them). Nothing is sent anywhere: the list lives in the browser's own storage, so it stays in that browser and goes with its site data.

Scheme generation then searches floor counts, front-yard depths and side margins. Each candidate gets a surface parking layout (2.5 × 5 m bays, 6 m aisle) and is checked independently by the rule evaluator. Two distinct passing schemes are shown; if none pass, the closest are shown with their failing checks.

The number of floors is an output, not an input: the search tries every count up to the highest under 23 m and shows what fits. Scheme A is the passing scheme with the most floor area, which can be shorter than the tallest one that passes (on the demo plot with surface parking a 3-floor scheme holds more than a 4-floor one, because the fourth floor needs a bigger yard to park). If you have a height in mind, the Floors option caps the schemes: Scheme A is then the most floor area at that height, Scheme B a more open layout at the same height when one passes, and a message says whether that height passes and, if not, which check stops it. The envelope is not cut; it always shows what the rules allow.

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
| Condominium in Y.6 | up to 10,000 m² on any road; above that a 30 m road or a station within 500 m | Plan clause 13, item 11 |
| Office in Y.6 | up to 1,000 m² operating area on any road; to 2,000 m² a 16 m road; to 5,000 m² a 30 m road; a station within 500 m replaces the road width; more than 5,000 m² is not permitted | Plan clause 13, item 13 |
| Canal setback | Canal under 10 m wide: 3 m from its bank · 10 m or wider: 6 m. Parking areas, fences and drains are exempt | MR55 clause 42 |
| Parking | 1 per unit, 1 per 60 m² office, 1 per 120 m² for large buildings; 15+ spaces need a 6 m access road; driveway 20 m from junctions | BMA clauses 83–90, MR7 |
| Corner plot, height | Streets of different widths: height measured from the wider street while the building is 60 m or less along the narrower one (through lots, clause 45, are detected and flagged but not evaluated) | MR55 clauses 45-46 |
| Corner plot, cut | Corner under 135°: cut back 4 m along each street, nothing built in the cut | BMA clause 51 |
| Buildings on one plot | Walls with openings: 4 m (both up to 9 m), 5 m (one up to 9 m), 6 m (both 9–23 m). Solid wall: 2 / 3 m (new up to 15 m), 2.5 / 3.5 m (new 15–23 m), with a 1.8 m solid parapet | MR55 clause 48 |
| EIA | 80+ units or 4,000 m² usable | ONEP notification B.E. 2566, item 31 |

Every checklist row links to the Thai source document (hosted by the Association of Siamese Architects).

## Site data

- **Buildings:** Overture Maps release 2026-12-16, buildings theme (Google Open Buildings, Microsoft ML Buildings, OpenStreetMap), over the whole zone plus 150 m, overlapping footprints merged at build time (5,603 buildings).
- **Heights:** estimated from footprint size and type. No open dataset has heights for this area (0 of 6,214 source rows).
- **Streets, canals, land use, junctions, rapid-transit stations:** © OpenStreetMap contributors, extracted once into `context.json`. A junction is a node where three or more road arms meet, so a street merely split into two ways does not count. Only open rail stations count: bus stops and stations under construction do not.
- **Map:** MapLibre GL JS with our own style; optional satellite view from Esri World Imagery (attribution shown; a production deployment would need a licensed imagery provider).

## The covered zone

The tool covers one zone: the **Y.6-7** area of medium-density residential land that contains the demo site. Its outline is traced from the published plan map by `scripts/fetch-zone.mjs` into `src/data/zone.json`, shaded on the map and drawn as a dark orange line with a pale halo. The plan uses one orange for Y.4, Y.5 and Y.6, so the area was taken as the orange region containing the site, which carries the single label ย.6-7; its boundary is accurate to about 16 m (the map's pixel size). A plot is only evaluated when it sits entirely inside the area (with a 16 m tolerance): finishing an outline outside it is refused, and dragging a corner past the line blocks the plot with a message. Two pockets inside the outline (about 22,000 m² each) were traced as not Y.6-7: they are left unshaded and plots there are refused. The tint is drawn above the map's land-use polygons, so it covers the whole covered area evenly; water and roads stay untinted.

## Limitations

- Concept-stage only. Not a permit review. Fire, structural, sanitation and room-layout rules are not evaluated.
- High-rise (≥ 23 m) and extra-large (≥ 10,000 m²) regimes are flagged, not evaluated.
- The demo outline is a hypothetical plot over real land; it is not a registered parcel.
- Road width is an assumption (8 m) unless the user changes it; the legal right-of-way is not in the data.
- Office operating area and residential unit counts are derived from assumed ratios the user can change.
- Only the Y.6-7 area is covered, so a plot outside it is refused. The Y.6 rules in the plan are one list for all of Y.6; the numbered sub-areas are map labels.
- Canal widths are not in the map data: 10 m is assumed until set. The station distance is a straight line from the mapped station point, not a walking route.
- The frontage setback is always measured from the plot's front edge, even where the plot stands back from the street; that is conservative by the size of the gap (0.5 m on the demo plot).
