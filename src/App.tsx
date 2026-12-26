import { useEffect, useMemo, useRef, useState } from 'react';
import { MapCanvas, type LayerGroup, type PlotState, type ViewState } from './map/MapCanvas';
import { context, siteFrame } from './map/context';
import { computeEnvelope, dedupeRing, ensureCCW, evaluateScenario, initEngine, makeFrame, toLocal, toLonLat, validateRing } from './engine';
import { DEMO_PLOT_LONLAT, ROAD, SITE } from './data/site';
import { Checklist, DesignCards, InputPanel, Metrics, Messages, RulesList, StageTools, type RoadState, type Options } from './ui/Panels';
import type { Design, Envelope, Frame, Pt, Ring, ScenarioInput, ScenarioResult } from './engine/types';

const buildingBoxes = context.buildings.map((b) => {
  const xs = b.r.map((p) => p[0]);
  const ys = b.r.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number];
});

const pip = (p: Pt, r: Ring) => {
  let c = false;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % r.length];
    if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
};

function demoPlot(): PlotState {
  const [lon, lat] = DEMO_PLOT_LONLAT[0];
  const frame = makeFrame(lon, lat);
  const ring = DEMO_PLOT_LONLAT.map(([lo, la]) => toLocal(frame, lo, la));
  return { ring: ensureCCW(dedupeRing(ring)), frame, frontEdge: 0 };
}

const defaultOptions: Options = { use: 'condo', floorHeight: 3, parking: 'surface', unitSize: 70, efficiency: 0.75, officeRatio: 0.8 };
const defaultRoad: RoadState = { width: ROAD.width, widthSource: ROAD.widthSource };

export default function App() {
  const [engineReady, setEngineReady] = useState(false);
  const [plot, setPlot] = useState<PlotState | null>(null);
  const [pending, setPending] = useState<{ ring: Ring; frame: Frame } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [road, setRoad] = useState<RoadState>(defaultRoad);
  const [options, setOptions] = useState<Options>(defaultOptions);
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fitToken, setFitToken] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [intro, setIntro] = useState(true);
  const [view, setView] = useState<ViewState>({
    mode: '3d',
    satellite: false,
    show: { base: true, context: true, neighbors: true, setbacks: true, envelope: true, designs: true, works: true },
    selected: 'A',
    compare: false,
  });
  const previousPlot = useRef<PlotState | null>(null);

  useEffect(() => {
    initEngine().then(() => {
      setEngineReady(true);
      setPlot(demoPlot());
    });
  }, []);

  const validity = useMemo(() => (plot && engineReady ? validateRing(plot.ring) : { ok: true as boolean, reason: undefined }), [plot, engineReady]);

  const scenario: ScenarioInput | null = useMemo(() => {
    if (!plot || !engineReady || !validity.ok) return null;
    const junctions = context.junctions.map((j) => {
      const [lon, lat] = toLonLat(siteFrame, j[0], j[1]);
      return toLocal(plot.frame, lon, lat);
    });
    return { plot, road: { ...road, gap: 0, junctions }, ...options };
  }, [plot, road, options, engineReady, validity.ok]);

  const envelope: Envelope | null = useMemo(() => (scenario ? computeEnvelope(scenario) : null), [scenario]);

  useEffect(() => {
    if (!scenario) {
      setResult(null);
      return;
    }
    if (dragging) return;
    const t = window.setTimeout(() => setResult(evaluateScenario(scenario)), 40);
    return () => window.clearTimeout(t);
  }, [scenario, dragging]);

  useEffect(() => {
    if (result && view.selected === 'none') return;
    if (result && !result.designs.some((d) => d.id === view.selected)) {
      setView((v) => ({ ...v, selected: (result.designs[0]?.id ?? 'none') as ViewState['selected'] }));
    }
  }, [result, view.selected]);

  const hiddenBuildings = useMemo(() => {
    if (!plot) return [] as number[];
    const ringSite = plot.ring.map((p) => {
      const [lon, lat] = toLonLat(plot.frame, p[0], p[1]);
      return toLocal(siteFrame, lon, lat);
    });
    const xs = ringSite.map((p) => p[0]);
    const ys = ringSite.map((p) => p[1]);
    const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const ids: number[] = [];
    context.buildings.forEach((b, i) => {
      const bx = buildingBoxes[i];
      if (bx[2] < bb[0] || bx[0] > bb[2] || bx[3] < bb[1] || bx[1] > bb[3]) return;
      if (b.r.some((p) => pip(p, ringSite)) || ringSite.some((p) => pip(p, b.r))) ids.push(i);
    });
    return ids;
  }, [plot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'Enter' && drawing) finishDraw();
      if (e.key === 'Escape' && drawing) cancelDraw();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const startDraw = () => {
    previousPlot.current = plot;
    setPlot(null);
    setPending(null);
    setResult(null);
    setDrawing(true);
    setNotice('Click the map to add corners.');
  };

  const cancelDraw = () => {
    setDrawing(false);
    setPending(null);
    setNotice(null);
    if (previousPlot.current) {
      setPlot(previousPlot.current);
      setFitToken((t) => t + 1);
    }
  };

  const finishDraw = () => {
    if (!pending || pending.ring.length < 3) {
      setNotice('Add at least three corners.');
      return;
    }
    const ring = ensureCCW(dedupeRing(pending.ring));
    const v = validateRing(ring);
    if (!v.ok) {
      setNotice(v.reason ?? 'This outline cannot be used.');
      return;
    }
    setPlot({ ring, frame: pending.frame, frontEdge: 0 });
    setPending(null);
    setDrawing(false);
    setNotice(null);
    setFitToken((t) => t + 1);
  };

  const addPoint = (lng: number, lat: number) => {
    setPending((p) => {
      if (!p) {
        const frame = makeFrame(lng, lat);
        return { ring: [[0, 0]] as Ring, frame };
      }
      const pt = toLocal(p.frame, lng, lat);
      const last = p.ring[p.ring.length - 1];
      if (Math.hypot(last[0] - pt[0], last[1] - pt[1]) < 0.5) return p;
      return { ...p, ring: [...p.ring, pt] };
    });
  };

  const moveVertex = (i: number, lng: number, lat: number) => {
    setPlot((p) => {
      if (!p) return p;
      const ring = p.ring.map((q, k) => (k === i ? toLocal(p.frame, lng, lat) : q)) as Ring;
      return { ...p, ring };
    });
    setDragging(true);
  };

  const deleteVertex = (i: number) => {
    setPlot((p) => {
      if (!p || p.ring.length <= 3) return p;
      const n = p.ring.length;
      const ring = p.ring.filter((_, k) => k !== i) as Ring;
      let frontEdge = p.frontEdge;
      if (frontEdge === i) frontEdge = i === 0 ? n - 2 : i - 1;
      else if (frontEdge > i) frontEdge -= 1;
      return { ...p, ring, frontEdge };
    });
  };

  const loadPreset = (kind: 'demo' | 'lshape' | 'narrow' | 'office') => {
    const demo = demoPlot();
    const shapes: Record<string, Ring> = {
      demo: demo.ring,
      lshape: [[0, 0], [34, 0], [34, 22], [14, 22], [14, 40], [0, 40]],
      narrow: [[0, 0], [12, 0], [12, 50], [0, 50]],
      office: demo.ring,
    };
    setPlot({ ring: shapes[kind] ?? demo.ring, frame: demo.frame, frontEdge: 0 });
    setRoad(defaultRoad);
    setPending(null);
    setDrawing(false);
    setNotice(null);
    setOptions(kind === 'office' ? { ...defaultOptions, use: 'office', floorHeight: 3.6 } : defaultOptions);
    setFitToken((t) => t + 1);
  };

  const resetDemo = () => {
    setPlot(demoPlot());
    setRoad(defaultRoad);
    setOptions(defaultOptions);
    setPending(null);
    setDrawing(false);
    setNotice(null);
    setFitToken((t) => t + 1);
  };

  const selected: Design | null = result?.designs.find((d) => d.id === view.selected) ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" />
          <div>
            <h1>Bangkok Build Envelope</h1>
            <p>
              {SITE.area} · {SITE.road} · Zone <b>{SITE.zone}</b>
            </p>
          </div>
        </div>
        <div className="topbar-right">
          <span className="tag">Concept-stage check · not a permit review</span>
        </div>
      </header>
      <div className="workspace">
        <aside className="panel left">
          <InputPanel
            plot={plot}
            road={road}
            options={options}
            onRoad={setRoad}
            onOptions={setOptions}
            onDraw={startDraw}
            onReset={resetDemo}
            onPreset={loadPreset}
            drawing={drawing}
            onCancel={cancelDraw}
            onFinish={finishDraw}
            hiddenCount={hiddenBuildings.length}
          />
        </aside>
        <main className="stage">
          {!engineReady && <div className="loading">Loading geometry engine…</div>}
          <MapCanvas
            plot={plot}
            pending={pending}
            drawing={drawing}
            envelope={envelope}
            result={result}
            dragging={dragging}
            hiddenBuildings={hiddenBuildings}
            view={view}
            fitToken={fitToken}
            focus={focus}
            onAddPoint={addPoint}
            onFinishDraw={finishDraw}
            onCancelDraw={cancelDraw}
            onMoveVertex={moveVertex}
            onEndDrag={() => setDragging(false)}
            onDeleteVertex={deleteVertex}
            onSetFrontEdge={(i) => setPlot((p) => (p ? { ...p, frontEdge: i } : p))}
          />
          <StageTools view={view} onView={setView} />
          <div className="legend">
            <span><i className="sw envelope" />Allowed envelope</span>
            <span><i className="sw front" />Road setback</span>
            <span><i className="sw private" />Private setback</span>
            <span><i className="sw scheme" />Scheme</span>
            <span><i className="sw planting" />Planting</span>
            <span><i className="sw parking" />Parking</span>
          </div>
          {intro && (
            <div className="intro" onClick={() => setIntro(false)} role="dialog" aria-label="How to use">
              <div className="intro-card">
                <h2>What can be built on this plot?</h2>
                <ol>
                  <li><b>Shape the plot.</b> Drag its corners, or draw a new one. Click an edge to choose which side faces the road.</li>
                  <li><b>Set the inputs.</b> Road width, building type and parking. Rules, envelope and schemes update as you change them.</li>
                  <li><b>Read the result.</b> Compare Scheme A and B. Click any checklist row to see the rule, the numbers and the Thai source.</li>
                </ol>
                <p>The orange volume is where a building may go. Neighbour heights are estimates; this is a concept-stage check, not a permit review.</p>
                <button className="btn primary" onClick={() => setIntro(false)}>Start</button>
              </div>
            </div>
          )}
          <div className={`stage-hint ${drawing ? 'active' : ''}`}>
            {drawing
              ? `${pending?.ring.length ?? 0} corners. Click to add, double-click or press Enter to finish, Esc to cancel.`
              : 'Drag corners to reshape · click an edge to set the frontage · right-click a corner to remove it'}
          </div>
        </main>
        <aside className="panel right">
          <Metrics envelope={envelope} design={selected} result={result} plot={plot} />
          <Messages result={result} notice={notice} validity={validity} />
          <DesignCards designs={result?.designs ?? []} selected={view.selected} compare={view.compare} onSelect={(id) => setView((v) => ({ ...v, selected: id }))} onCompare={(c) => setView((v) => ({ ...v, compare: c }))} dragging={dragging} />
          <Checklist design={selected} scenario={result?.checks ?? []} onFocus={(id) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))} />
          <RulesList />
        </aside>
      </div>
    </div>
  );
}
