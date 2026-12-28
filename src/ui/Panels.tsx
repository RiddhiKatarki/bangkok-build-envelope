import { useState, type ReactNode } from 'react';
import type { Design, Envelope, RuleResult, RuleStatus, ScenarioResult, TransitAccess, Use, ParkingStrategy, RoadWidthSource } from '../engine/types';
import type { LayerGroup, PlotState, ViewState } from '../map/MapCanvas';
import { CANAL, CLASS, HEIGHT, OPEN_SPACE, PARKING, SETBACK, SOURCES, USE_RULES, ZONE } from '../engine/rules';
import type { PresetKind } from '../data/site';
import { savedDate } from '../data/savedPlots';

export interface RoadState {
  width: number;
  widthSource: RoadWidthSource;
}
export interface Options {
  use: Use;
  floorHeight: number;
  /** A ceiling on floors, or null for the most the rules allow. */
  maxFloors: number | null;
  parking: ParkingStrategy;
  unitSize: number;
  efficiency: number;
  officeRatio: number;
  solidWalls: boolean;
}

export const fmt = (v: number, d = 0) => v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

const Flag = ({ s }: { s: RuleStatus }) => <span className={`flag ${s}`}>{s === 'pass' ? '✓' : s === 'fail' ? '✕' : s === 'review' ? '!' : s === 'info' ? 'i' : '–'}</span>;

function Section({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h3>{title}</h3>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.v} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function InputPanel(p: {
  plot: PlotState | null;
  road: RoadState;
  options: Options;
  onRoad: (r: RoadState) => void;
  onOptions: (o: Options) => void;
  onDraw: () => void;
  onReset: () => void;
  onPreset: (kind: PresetKind) => void;
  corner: { name: string; edge: number; throughLot: boolean; enabled: boolean; width: number; assumed: boolean } | null;
  onCornerToggle: (on: boolean) => void;
  onCornerWidth: (w: number) => void;
  canal: { names: string; edges: number[]; enabled: boolean; width: number; assumed: boolean; mapped: boolean } | null;
  onCanalToggle: (on: boolean) => void;
  onCanalWidth: (w: number) => void;
  transit: TransitAccess | null;
  buildings: { total: number; kept: number; clearedArea: number };
  drawing: boolean;
  onCancel: () => void;
  onFinish: () => void;
  saved: { id: string; name: string; area: number; savedAt: string }[];
  activeSavedId: string | null;
  canSave: boolean;
  defaultName: string;
  onSave: (name: string | null) => void;
  onOpenSaved: (id: string) => void;
  onDeleteSaved: (id: string) => void;
}) {
  const o = p.options;
  const set = (patch: Partial<Options>) => p.onOptions({ ...o, ...patch });
  const mostFloors = HEIGHT.maxFloors(o.floorHeight);
  // A limit at or above what the rules allow is the automatic setting, so that is how it is shown.
  const floorLimit = o.maxFloors !== null && o.maxFloors < mostFloors ? o.maxFloors : null;
  return (
    <div className="panel-inner">
      <div className="site-card">
        <div className="site-zone">Zone {SITE_ZONE}</div>
        <div className="site-name">Soi Ram Inthra 62</div>
        <div className="site-sub">Ram Inthra, Khan Na Yao, Bangkok</div>
      </div>

      <Section
        title="Plot"
        extra={
          <span className="muted">
            {p.plot ? `${p.plot.ring.length} corners` : p.drawing ? 'drawing' : 'none'}
          </span>
        }
      >
        {p.drawing ? (
          <div className="row">
            <button className="btn primary" onClick={p.onFinish}>
              Finish outline
            </button>
            <button className="btn" onClick={p.onCancel}>
              Cancel
            </button>
          </div>
        ) : (
          <div className="row">
            <button className="btn" onClick={p.onDraw} disabled={!p.plot}>
                Draw new plot
            </button>
            <button className="btn" onClick={p.onReset}>
              Demo plot
            </button>
          </div>
        )}
        {!p.drawing && (
          <div className="presets">
            <span>Try</span>
            <button className="chip on" onClick={() => p.onPreset('lshape')}>L-shaped plot</button>
            <button className="chip on" onClick={() => p.onPreset('narrow')}>Narrow plot</button>
            <button className="chip on" onClick={() => p.onPreset('corner')}>Corner plot</button>
            <button className="chip on" onClick={() => p.onPreset('office')}>Office on demo plot</button>
            <button className="chip on" onClick={() => p.onPreset('transit')}>Office by the station</button>
            <button className="chip on" onClick={() => p.onPreset('canal')}>Canal-side plot</button>
          </div>
        )}
        {!p.drawing && (
          <SavedPlots saved={p.saved} activeSavedId={p.activeSavedId} canSave={p.canSave} defaultName={p.defaultName} onSave={p.onSave} onOpenSaved={p.onOpenSaved} onDeleteSaved={p.onDeleteSaved} />
        )}
        <p className="help">The demo outline is a hypothetical plot over real land.</p>
        <p className="help">Drag one of the small + marks on an edge to add a corner. Right-click a corner to remove it, or click it and press Delete. While drawing, corners within 4 m of a street snap to its boundary, right-click takes back the last corner, and the outline turns red if it would cover a street or canal. A plot cannot include a public street.</p>
      </Section>

      <Section title="Existing buildings" extra={<span className="muted">click a building on the map to keep it</span>}>
        <BuildingSummary buildings={p.buildings} />
        {p.buildings.kept > 0 && (
          <>
            <p className="help">A new building with windows must stay 4–6 m from a kept building, depending on heights (solid walls: 2–3.5 m). The kept footprints also count against open space.</p>
            <label className="check">
              <input type="checkbox" checked={o.solidWalls} onChange={(e) => set({ solidWalls: e.target.checked })} />
              Solid walls toward kept buildings (no windows, 1.8 m parapet)
            </label>
          </>
        )}
      </Section>

      <Section title="Frontage" extra={<span className="muted">edge {p.plot ? p.plot.frontEdge + 1 : '–'} faces the road</span>}>
        <label className="field">
          <span>Road width</span>
          <em>
            {p.road.width} m <i className="src">{p.road.widthSource === 'imagery' ? 'imagery estimate' : p.road.widthSource === 'user' ? 'set by you' : 'assumed'}</i>
          </em>
        </label>
        <input type="range" min={4} max={30} step={0.5} value={p.road.width} onChange={(e) => p.onRoad({ width: Number(e.target.value), widthSource: 'user' })} />
        <div className="range-labels">
          <span>4 m</span>
          <span>30 m</span>
        </div>
        <p className="help">
          {p.road.width < 10 ? `Under 10 m: setback is 6 m from the centreline, so ${fmt(Math.max(0, 6 - p.road.width / 2), 1)} m inside the plot.` : p.road.width <= 20 ? `10–20 m: setback is 10% of the width (${fmt(0.1 * p.road.width, 1)} m) from the road boundary.` : 'Over 20 m: setback is 2 m from the road boundary.'}
        </p>
        <p className="help">
          {p.transit
            ? <>Rapid transit: <b>{p.transit.station}</b> ({p.transit.line}) is {fmt(p.transit.distance)} m away, {p.transit.distance <= USE_RULES.transitRadius ? <>within {USE_RULES.transitRadius} m, so the road-width conditions for large condominiums and offices do not apply</> : <>over {USE_RULES.transitRadius} m, so the road-width conditions apply</>}.</>
            : 'No open rapid-transit station within 1 km of the plot.'}
        </p>
      </Section>

      {p.corner && (
        <Section title={p.corner.throughLot ? 'Through lot' : 'Corner plot'} extra={<span className="muted">detected, override below</span>}>
          <label className="check">
            <input type="checkbox" checked={p.corner.enabled} onChange={(e) => p.onCornerToggle(e.target.checked)} />
            {p.corner.name} runs along edge {p.corner.edge + 1}
          </label>
          {p.corner.enabled && (
            <>
              <label className="field">
                <span>Its width</span>
                <input
                  type="number"
                  min={3}
                  max={30}
                  step={0.5}
                  value={p.corner.width}
                  onChange={(e) => p.onCornerWidth(Math.min(30, Math.max(3, Number(e.target.value) || 3)))}
                />
              </label>
              <p className="help">
                {p.corner.throughLot
                  ? 'Two streets on opposite sides. Each gets its own setback. The clause 45 wider-street height rule for through lots is not evaluated, so height is measured from the frontage.'
                  : 'Each street gets its own setback, the corner is cut 4 m along both streets, and height is measured from the wider street while the building stays within 60 m along the narrower one (clause 46).'}
                {p.corner.assumed ? ' Width assumed from the street type.' : ''}
              </p>
            </>
          )}
        </Section>
      )}

      {p.canal && (
        <Section title="Canal" extra={<span className="muted">detected, override below</span>}>
          <label className="check">
            <input type="checkbox" checked={p.canal.enabled} onChange={(e) => p.onCanalToggle(e.target.checked)} />
            {p.canal.names} runs along edge{p.canal.edges.length > 1 ? 's' : ''} {p.canal.edges.map((e) => e + 1).join(' and ')}
          </label>
          {p.canal.enabled && (
            <>
              <label className="field">
                <span>Its width</span>
                <input type="number" min={2} max={40} step={0.5} value={p.canal.width} onChange={(e) => p.onCanalWidth(Math.min(40, Math.max(2, Number(e.target.value) || 2)))} />
              </label>
              <p className="help">
                {p.canal.width < CANAL.wide ? 'Under 10 m wide: buildings stay 3 m from its bank.' : '10 m or wider: buildings stay 6 m from its bank.'} Parking areas, fences and drains may stay in the strip.
                {p.canal.assumed ? (p.canal.mapped ? ' Width as mapped.' : ' Canals are mapped as lines without a width, so 10 m is assumed: set it if you know it.') : ''}
              </p>
            </>
          )}
        </Section>
      )}

      <Section title="Building type">
        <Segmented value={o.use} options={[{ v: 'condo', label: 'Condominium' }, { v: 'office', label: 'Office' }]} onChange={(use) => set(use === 'office' ? { use, floorHeight: Math.max(o.floorHeight, 3.2) } : { use })} />
        <div className="rule-hint">
          {o.use === 'condo' ? 'Housing: 30% of the land must stay open, 1 parking space per unit.' : 'Office: 10% of the land must stay open, 1 space per 60 m² of operating area.'}
        </div>
      </Section>

      <Section title="Options">
        <label className="field">
          <span>Floor-to-floor height</span>
          <em>{o.floorHeight.toFixed(1)} m</em>
        </label>
        <input
          type="range"
          min={o.use === 'office' ? 3 : 2.6}
          max={o.use === 'office' ? 4.6 : 3.6}
          step={0.1}
          value={o.floorHeight}
          onChange={(e) => {
            const floorHeight = Number(e.target.value);
            // A limit the taller floors have used up is no longer a limit.
            set({ floorHeight, maxFloors: o.maxFloors !== null && o.maxFloors >= HEIGHT.maxFloors(floorHeight) ? null : o.maxFloors });
          }}
        />
        <label className="field">
          <span>Floors</span>
          <select value={floorLimit ?? ''} onChange={(e) => set({ maxFloors: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Auto · up to {mostFloors}</option>
            {Array.from({ length: mostFloors - 1 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {floorLimit !== null && <p className="help">Schemes stay within {floorLimit} floor{floorLimit === 1 ? '' : 's'}; the envelope still shows what the rules allow.</p>}
        <label className="field">
          <span>Parking</span>
        </label>
        <Segmented value={o.parking} options={[{ v: 'surface', label: 'Surface' }, { v: 'capacity', label: 'Capacity study' }]} onChange={(parking) => set({ parking })} />
        {o.use === 'condo' ? (
          <>
            <label className="field">
              <span>Average unit size</span>
              <input type="number" min={30} max={300} step={5} value={o.unitSize} onChange={(e) => set({ unitSize: Math.min(300, Math.max(30, Number(e.target.value) || 30)) })} />
            </label>
            <label className="field">
              <span>Usable share of floor area</span>
              <input type="number" min={50} max={95} step={1} value={Math.round(o.efficiency * 100)} onChange={(e) => set({ efficiency: Math.min(0.95, Math.max(0.5, Number(e.target.value) / 100)) })} />
            </label>
          </>
        ) : (
          <label className="field">
            <span>Operating share of floor area</span>
            <input type="number" min={50} max={95} step={1} value={Math.round(o.officeRatio * 100)} onChange={(e) => set({ officeRatio: Math.min(0.95, Math.max(0.5, Number(e.target.value) / 100)) })} />
          </label>
        )}
      </Section>
    </div>
  );
}

const SITE_ZONE = 'Y.6-7';

/** The plots saved in this browser: name the current one to save it, click one to open it. */
function SavedPlots(p: {
  saved: { id: string; name: string; area: number; savedAt: string }[];
  activeSavedId: string | null;
  canSave: boolean;
  defaultName: string;
  onSave: (name: string | null) => void;
  onOpenSaved: (id: string) => void;
  onDeleteSaved: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const save = () => {
    p.onSave(name.trim() || null);
    setName('');
  };
  return (
    <div className="saved">
      <div className="saved-head">
        <h4>Saved plots</h4>
        <span className="muted">kept in this browser</span>
      </div>
      <div className="row">
        <input
          type="text"
          aria-label="Name for the saved plot"
          placeholder={p.defaultName}
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
          }}
        />
        <button className="btn" onClick={save} disabled={!p.canSave} title={p.canSave ? 'Save this plot with its inputs' : 'Only a plot the tool can evaluate can be saved'}>
          Save
        </button>
      </div>
      {p.saved.length ? (
        <ul className="saved-list">
          {p.saved.map((s) => (
            <li key={s.id} className={s.id === p.activeSavedId ? 'active' : ''}>
              <button type="button" className="saved-load" onClick={() => p.onOpenSaved(s.id)} title="Open this plot">
                <span className="saved-name">{s.name}</span>
                <span className="saved-meta">
                  {fmt(s.area)} m² · {savedDate(s.savedAt)}
                  {s.id === p.activeSavedId ? ' · current' : ''}
                </span>
              </button>
              <button type="button" className="saved-delete" aria-label={`Delete ${s.name}`} title="Delete this saved plot" onClick={() => p.onDeleteSaved(s.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="help">Save a plot to come back to it later. It is kept in this browser with its road width, building type and kept buildings, and the others are outlined on the map while you work on one.</p>
      )}
    </div>
  );
}

function BuildingSummary({ buildings }: { buildings: { total: number; kept: number; clearedArea: number } }) {
  if (!buildings.total) return <p className="help">No existing buildings inside the plot.</p>;
  const cleared = buildings.total - buildings.kept;
  return (
    <div className="summary-row">
      <div>
        <b className="cleared">{cleared}</b>
        <span>to be cleared</span>
        <i>{buildings.kept ? `${fmt(buildings.clearedArea)} m²` : `about ${fmt(buildings.clearedArea)} m²`}</i>
      </div>
      <div>
        <b className="kept">{buildings.kept}</b>
        <span>kept</span>
        <i>{buildings.kept ? 'separation rule applies' : 'click one to keep it'}</i>
      </div>
    </div>
  );
}

export function Metrics(p: { envelope: Envelope | null; design: Design | null; result: ScenarioResult | null; plot: PlotState | null }) {
  const e = p.envelope;
  const d = p.design;
  const coverage = e ? (e.buildableArea / e.plotArea) * 100 : 0;
  const cap = e ? e.heightPlane.cap : 0;
  const heightSetback = e ? (e.setbacks.find((s) => s.index === e.heightPlane.frontEdge)?.applied ?? 0) : 0;
  const frontAllowed = e ? 2 * (e.heightPlane.width + e.heightPlane.gap + heightSetback) : 0;
  return (
    <div className="metrics">
      <div className="metric-grid">
        <div className="metric">
          <span>Land area</span>
          <b>{e ? fmt(e.plotArea) : '–'}</b>
          <i>m²</i>
        </div>
        <div className="metric">
          <span>Footprint after setbacks</span>
          <b>{e ? fmt(e.buildableArea) : '–'}</b>
          <i>
            m² · {coverage.toFixed(0)}% of land
          </i>
        </div>
        <div className="metric">
          <span>Max footprint</span>
          <b>{e ? fmt(e.maxFootprint) : '–'}</b>
          <i>m² · open-space rule</i>
        </div>
        <div className="metric">
          <span>{e?.heightPlane.wider ? 'Height limit at the wider street' : 'Height limit at front line'}</span>
          <b>{e ? fmt(frontAllowed, 1) : '–'}</b>
          <i>m · rises 2 m per metre back</i>
        </div>
        <div className="metric">
          <span>Floor-area budget</span>
          <b>{e ? fmt(e.budget) : '–'}</b>
          <i>
            m² · FAR {ZONE.far}:1, capped at {e ? e.regime.floors : 0} floors
          </i>
        </div>
        <div className="metric">
          <span>Scheme floor area</span>
          <b>{d ? fmt(d.gfa) : '–'}</b>
          <i>{d ? `FAR ${d.far.toFixed(2)} of ${ZONE.far}` : 'select a scheme'}</i>
        </div>
      </div>
      {d && e && (
        <div className="bars">
          <Bar label="Floor area used" value={d.gfa / e.farMax} text={`${((d.gfa / e.farMax) * 100).toFixed(0)}% of FAR`} />
          <Bar label="Land covered" value={d.footprint / e.plotArea} max={1 - (d.openRatio > 0.3 ? 0.3 : 0.1)} text={`${(d.openRatio * 100).toFixed(0)}% open`} />
          <Bar label={`Parking ${d.parking ? 'on the surface' : 'needed'}`} value={d.parking ? d.parking.provided / Math.max(1, d.parkingRequired) : 0} text={`${d.parking?.provided ?? 0} of ${d.parkingRequired}`} />
        </div>
      )}
    </div>
  );
}

function Bar({ label, value, text, max }: { label: string; value: number; text: string; max?: number }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className="bar-row">
      <span>{label}</span>
      <div className="bar">
        <div className={`fill ${v >= 0.999 ? 'full' : ''}`} style={{ width: `${v * 100}%` }} />
        {max !== undefined && <div className="mark" style={{ left: `${max * 100}%` }} />}
      </div>
      <em>{text}</em>
    </div>
  );
}

export function Messages(p: { result: ScenarioResult | null; notice: string | null; validity: { ok: boolean; reason?: string }; action?: { label: string; run: () => void } | null; noFrontage?: boolean }) {
  const items = [...(p.validity.ok ? [] : [p.validity.reason ?? 'Plot invalid']), ...(p.notice ? [p.notice] : []), ...(p.noFrontage ? ['No street within 30 m of the front edge. Setback and height rules need a road beside the plot.'] : []), ...(p.result?.messages ?? [])];
  if (!items.length) return null;
  return (
    <div className="messages">
      {items.map((m, i) => (
        <div key={i} className={`message ${!p.validity.ok && i === 0 ? 'error' : ''}`}>
          <span>{m}</span>
          {i === 0 && !p.validity.ok && p.action && (
            <button className="btn small" onClick={p.action.run}>
              {p.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function DesignCards(p: { designs: Design[]; selected: string; compare: boolean; onSelect: (id: 'A' | 'B' | 'none') => void; onCompare: (c: boolean) => void; dragging: boolean }) {
  if (!p.designs.length) return null;
  return (
    <section className="section">
      <div className="section-head">
        <h3>Concept schemes</h3>
        <label className="check">
          <input type="checkbox" checked={p.compare} onChange={(e) => p.onCompare(e.target.checked)} /> Compare
        </label>
      </div>
      <div className="cards">
        {p.designs.map((d) => (
          <button key={d.id} className={`card ${p.selected === d.id ? 'selected' : ''} ${d.feasible ? '' : 'failing'} ${p.dragging ? 'stale' : ''}`} onClick={() => p.onSelect(d.id as 'A' | 'B' | 'none')}>
            <div className="card-top">
              <span className="card-id">{d.id}</span>
              <span className="card-label">{d.label.replace(/^Scheme [AB] · /, '')}</span>
              <span className={`pill ${d.feasible ? 'ok' : 'bad'}`}>{d.feasible ? 'passes' : 'fails'}</span>
            </div>
            <div className="card-stats">
              <div>
                <b>{fmt(d.gfa)}</b>
                <span>m² floor area</span>
              </div>
              <div>
                <b>
                  {d.floors}
                  <small> fl</small>
                </b>
                <span>{d.height.toFixed(1)} m</span>
              </div>
              <div>
                <b>
                  {d.parking?.provided ?? '–'}
                  <small> / {d.parkingRequired}</small>
                </b>
                <span>parking {d.parking ? 'surface' : 'structure'}</span>
              </div>
              {d.units > 0 && (
                <div>
                  <b>{d.units}</b>
                  <span>units</span>
                </div>
              )}
            </div>
            <div className="card-foot">{d.limiting.length ? `Binding: ${d.limiting.join(', ')}` : 'Within every checked rule'}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

const GROUPS: [RuleResult['group'], string][] = [
  ['zone', 'Zone and use'],
  ['area', 'Floor area'],
  ['space', 'Open space and setbacks'],
  ['access', 'Parking and access'],
  ['approval', 'Approvals'],
];

export function Checklist(p: { design: Design | null; scenario: RuleResult[]; onFocus: (id: string) => void }) {
  if (!p.design) return null;
  const design: Design = p.design;
  const counts = { pass: 0, fail: 0, review: 0 };
  for (const c of design.checks) if (c.status in counts) counts[c.status as keyof typeof counts]++;
  const rows = [...p.scenario, ...design.checks];
  return (
    <section className="section">
      <div className="section-head">
        <h3>
          Scheme {design.id} checklist <span className="muted">{design.summary}</span>
        </h3>
      </div>
      <FloorSchedule design={design} />
      <div className="tally">
        <span className="t pass">{counts.pass} pass</span>
        <span className="t fail">{counts.fail} fail</span>
        <span className="t review">{counts.review} review</span>
      </div>
      {rows.map((c, i) => {
        const firstOfGroup = i === 0 || rows[i - 1].group !== c.group;
        const heading = GROUPS.find(([g]) => g === c.group)?.[1];
        return (
          <div key={c.id}>
            {firstOfGroup && <div className="group">{heading}</div>}
            <button type="button" className={`check-row ${c.status}`} onClick={() => p.onFocus(c.id)} title="Highlight on the map">
              <Flag s={c.status} />
              <div className="check-body">
                <div className="check-title">
                  <span>{c.title}</span>
                  {(c.required !== undefined || c.actual !== undefined) && (
                    <em>
                      {c.actual !== undefined && <>{fmt(c.actual, Number.isInteger(c.actual) ? 0 : 1)} </>}
                      {c.required !== undefined && c.actual !== undefined && <> of </>}
                      {c.required !== undefined && (
                        <>
                          {fmt(c.required, Number.isInteger(c.required) ? 0 : 1)} {c.unit}
                        </>
                      )}
                      {c.required === undefined && c.unit && c.unit}
                    </em>
                  )}
                </div>
                <div className="check-note">{c.note}</div>
                {c.source && (
                  <a className="check-src" href={c.source.url} target="_blank" rel="noreferrer">
                    {c.source.doc}
                    {c.source.clause ? ` · ${c.source.clause}` : ''}
                  </a>
                )}
              </div>
            </button>
          </div>
        );
      })}
    </section>
  );
}

function FloorSchedule({ design }: { design: Design }) {
  let cum = 0;
  const rows = design.plates.map((p) => {
    cum += p.area;
    return { k: p.k, area: p.area, front: p.minFront, top: p.top, cum };
  });
  return (
    <table className="schedule">
      <thead>
        <tr>
          <th>Floor</th>
          <th>Area</th>
          <th>Set-back from road edge</th>
          <th>Top level</th>
          <th>Running total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.k}>
            <td>{r.k}</td>
            <td className="num">{fmt(r.area)} m²</td>
            <td className="num">{r.front.toFixed(1)} m</td>
            <td className="num">{r.top.toFixed(1)} m</td>
            <td className="num">{fmt(r.cum)} m²</td>
          </tr>
        ))}
        <tr className="sum">
          <td>Sum of floors</td>
          <td className="num">{fmt(cum)} m²</td>
          <td colSpan={2} />
          <td className="num">FAR {design.far.toFixed(2)}</td>
        </tr>
      </tbody>
    </table>
  );
}

export function RulesList() {
  const rows: { t: string; v: string; s: { doc: string; clause?: string; url?: string } }[] = [
    { t: 'Zone', v: `${ZONE.code} ${ZONE.subarea}: FAR ${ZONE.far}:1, open space ${ZONE.osr * 100}% of floor area, half of it permeable`, s: ZONE.source },
    { t: 'Open space, land', v: `Housing ${OPEN_SPACE.residentialLand * 100}%, other uses ${OPEN_SPACE.nonResidentialLand * 100}% of the land`, s: OPEN_SPACE.landSource },
    { t: 'Open space, plate', v: `Housing ${OPEN_SPACE.residentialPlate * 100}% of the largest floor plate`, s: OPEN_SPACE.plateSource },
    { t: 'Road setback', v: 'Under 10 m road: 6 m from centreline · 10–20 m: 10% of width · over 20 m: 2 m', s: SETBACK.roadSource },
    { t: 'Private boundary', v: 'Walls with openings: 2 m up to 9 m tall, 3 m from 9 to 23 m', s: SETBACK.openingsSource },
    { t: 'Surrounding clearance', v: '1 m around buildings up to 15 m, 2 m above', s: SETBACK.clearanceSource },
    { t: 'Height plane', v: 'Height at any point ≤ 2 × distance to the opposite road boundary', s: SETBACK.heightSource },
    { t: 'High-rise', v: `23 m or taller: Ministerial Regulation No. 33 applies (not evaluated)`, s: SOURCES.mr33 },
    { t: 'Condominium in Y.6', v: `Up to ${USE_RULES.condoMaxArea.toLocaleString()} m² on any road; above that a ${USE_RULES.condoRoadWidth} m road or a station within ${USE_RULES.transitRadius} m`, s: USE_RULES.source },
    { t: 'Office in Y.6', v: `Up to 1,000 m² operating area on any road; 2,000 m² needs a 16 m road; ${USE_RULES.officeMaxArea.toLocaleString()} m² needs a ${USE_RULES.officeBands.at(-1)!.road} m road; within ${USE_RULES.transitRadius} m of a station the road widths do not apply; more is not permitted`, s: USE_RULES.source },
    { t: 'Canal setback', v: 'Canal under 10 m wide: 3 m from its bank · 10 m or wider: 6 m. Parking areas, fences and drains are exempt', s: CANAL.source },
    { t: 'Parking', v: '1 space per unit (housing), 1 per 60 m² operating area (office), 1 per 120 m² for large buildings; 15+ spaces need a 6 m access road', s: PARKING.bmaSource },
  ];
  return (
    <section className="section">
      <div className="section-head">
        <h3>Rules applied</h3>
      </div>
      <div className="rules">
        {rows.map((r) => (
          <div key={r.t} className="rule-row">
            <span>{r.t}</span>
            <div>
              <p>{r.v}</p>
              {r.s.url && (
                <a href={r.s.url} target="_blank" rel="noreferrer">
                  {r.s.doc}
                  {r.s.clause ? ` · ${r.s.clause}` : ''}
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function StageTools(p: { view: ViewState; onView: (v: ViewState) => void; onOrbit: (on: boolean) => void; canOrbit: boolean }) {
  const v = p.view;
  const toggle = (k: LayerGroup) => p.onView({ ...v, show: { ...v.show, [k]: !v.show[k] } });
  const chips: [LayerGroup, string][] = [
    ['zone', 'Zone area'],
    ['saved', 'Saved plots'],
    ['envelope', 'Envelope'],
    ['setbacks', 'Setbacks'],
    ['neighbors', 'Neighbours'],
    ['works', 'Parking & planting'],
    ['clearMarks', 'Marked for clearance'],
  ];
  return (
    <div className="stage-tools">
      <div className="segmented small">
        <button className={v.mode === '3d' && !v.orbit ? 'on' : ''} onClick={() => p.onView({ ...v, mode: '3d', orbit: false })}>
          3D
        </button>
        <button className={v.mode === 'top' ? 'on' : ''} onClick={() => p.onView({ ...v, mode: 'top', orbit: false })}>
          Top
        </button>
        <button className={v.satellite ? 'on' : ''} onClick={() => p.onView({ ...v, satellite: !v.satellite })}>
          Satellite
        </button>
        <button className={v.orbit ? 'on' : ''} onClick={() => p.onOrbit(!v.orbit)} disabled={!v.orbit && !p.canOrbit} title="Turn around the plot" aria-pressed={v.orbit}>
          360°
        </button>
      </div>
      <div className="chips">
        {chips.map(([k, label]) => (
          <button key={k} className={`chip ${v.show[k] ? 'on' : ''}`} onClick={() => toggle(k)}>
            {label}
          </button>
        ))}
        <button className={`chip ${v.solid ? 'on' : ''}`} onClick={() => p.onView({ ...v, solid: !v.solid })} title="Draw the selected scheme opaque, with a band at every floor">
          Solid scheme
        </button>
      </div>
    </div>
  );
}
