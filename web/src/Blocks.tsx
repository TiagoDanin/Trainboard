import {
  Activity, Bike, CalendarDays, Droplets, Dumbbell, Flag, Footprints, HeartPulse, Layers, ListChecks, Moon, PersonStanding, Sailboat, Scale, StickyNote,
  Timer, TrendingUp, Trophy, Volleyball, type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import Model, { type Muscle } from 'react-body-highlighter';
import type { Block, SourceName } from './api.ts';
import SpotlightCard from './bits/SpotlightCard.tsx';

type Viz<K extends Block['viz']['k']> = Extract<Block['viz'], { k: K }>;

const SPORT_STYLE: Record<string, { color: string; Icon: LucideIcon }> = {
  strength: { color: 'var(--data-1)', Icon: Dumbbell }, run: { color: 'var(--data-2)', Icon: Footprints }, treadmill: { color: 'var(--data-2)', Icon: Footprints },
  canoe: { color: 'var(--data-3)', Icon: Sailboat }, volleyball: { color: 'var(--data-4)', Icon: Volleyball },
  cycling: { color: 'var(--data-5)', Icon: Bike }, spinning: { color: 'var(--data-5)', Icon: Bike },
};
const sportStyle = (s = '') => SPORT_STYLE[s] ?? { color: 'var(--ink-3)', Icon: PersonStanding };

const BLOCK_ICON: Record<string, LucideIcon> = {
  week: CalendarDays, consistency: CalendarDays, muscles: PersonStanding, exercise: TrendingUp, volume: Layers, session: Dumbbell, records: Trophy, distance: Activity,
  pace: Timer, activities: Activity, sleep: Moon, steps: Footprints, heart: HeartPulse, water: Droplets, weight: Scale, goal: Flag, plan: ListChecks, note: StickyNote,
};

/** One tooltip for every mark: anything with data-tip shows it on hover and tap. */
export function Tooltip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const show = (event: Event) => {
      const mark = (event.target as Element).closest?.('[data-tip]');
      if (!mark) return setTip(null);
      const box = mark.getBoundingClientRect();
      const margin = 90;
      setTip({ text: mark.getAttribute('data-tip')!, x: Math.min(innerWidth - margin, Math.max(margin, box.left + box.width / 2)), y: box.top });
    };
    const hide = () => setTip(null);
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && hide();
    document.addEventListener('pointerover', show);
    document.addEventListener('pointerleave', hide);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerover', show);
      document.removeEventListener('pointerleave', hide);
      document.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  return tip && <div className="tooltip" role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>;
}

const Readout = ({ items }: { items: string[] }) => <ul className="sr-only">{items.map((t, i) => <li key={i}>{t}</li>)}</ul>;

/** Shows as many labels as fit without touching, always including the last one. */
function Axis({ labels, max }: { labels: string[]; max: number }) {
  const step = Math.max(1, Math.ceil(labels.length / max));
  return <div className="axis" aria-hidden="true">{labels.map((l, i) => <span key={i}>{(labels.length - 1 - i) % step === 0 ? l : ''}</span>)}</div>;
}

const fmt = (n: number, digits = 1) => n.toLocaleString('en-US', { maximumFractionDigits: digits });

/** Hatched bars with the latest one solid, or thin stems with a dot. Values live in the tooltip and in the card's big number. */
function Columns({ viz, dense }: { viz: Viz<'bars' | 'steps' | 'dots'>; dense: boolean }) {
  const values = [...viz.points.map((p) => p.v), ...(viz.ref ? [viz.ref.v] : [])];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const last = viz.points.length - 1;
  // Bars start at zero; dots show a range, so they use the span between the extremes.
  const height = (v: number) => {
    if (viz.k === 'bars') return (v / (high * 1.08 || 1)) * 100;
    const share = high === low ? 0.5 : (v - low) / (high - low);
    return 16 + (viz.lowerIsBetter ? 1 - share : share) * 74;
  };
  return (
    <div className="chart">
      <div className={`columns ${viz.k}`}>
        {viz.ref && <div className="reference" style={{ bottom: `${height(viz.ref.v)}%` }}><span>{viz.ref.label}</span></div>}
        {viz.points.map((p, i) => <div key={i} className={i === last ? 'column now' : 'column'} data-tip={p.tip}><i style={{ height: `${height(p.v)}%` }} /></div>)}
      </div>
      <Axis labels={viz.points.map((p) => p.label)} max={dense ? 2 : 5} />
      <Readout items={viz.points.map((p) => p.tip)} />
    </div>
  );
}

/** Load only changes when plates change, so the line moves in steps instead of slopes. */
function Steps({ viz, dense }: { viz: Viz<'bars' | 'steps' | 'dots'>; dense: boolean }) {
  const values = viz.points.map((p) => p.v);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const y = (v: number) => (span ? 86 - ((v - low) / span) * 66 : 50);
  const n = values.length;
  const line = values.map((v, i) => `${i ? `V${y(v)}` : `M0,${y(v)}`}H${((i + 1) / n) * 100}`).join('');
  const peak = values.indexOf(Math.max(...values));
  return (
    <div className="chart">
      <div className="steps">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="step-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity="0.32" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
          <path d={`${line}V100H0Z`} fill="url(#step-fill)" />
          <path className="stroke" d={line} />
        </svg>
        {viz.points.map((p, i) => (
          <div key={i} className={i === n - 1 ? 'step now' : 'step'} data-tip={p.tip} style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%` }}>
            {(i === n - 1 || i === peak) && <b style={{ top: `${y(p.v)}%` }}>{fmt(p.v, 2)}</b>}
            {i === n - 1 && <i style={{ top: `${y(p.v)}%` }} />}
          </div>
        ))}
      </div>
      <Axis labels={viz.points.map((p) => p.label)} max={dense ? 2 : 5} />
      <Readout items={viz.points.map((p) => p.tip)} />
    </div>
  );
}

const MATRIX = 27;
function Matrix({ viz }: { viz: Viz<'matrix'> }) {
  const last = viz.points.length - 1;
  return (
    <div className="chart">
      <div className="matrix">
        {viz.points.map((p, i) => (
          <div key={i} className={i === last ? 'now' : ''} data-tip={p.tip}>
            {Array.from({ length: MATRIX }, (_, n) => <i key={n} className={n < Math.round(p.v / viz.per) ? 'on' : ''} />)}
          </div>
        ))}
      </div>
      <Axis labels={viz.points.map((p) => p.label)} max={4} />
      <Readout items={viz.points.map((p) => p.tip)} />
    </div>
  );
}

const Days = ({ viz }: { viz: Viz<'days'> }) => (
  <ol className="days">
    {viz.days.map((d, i) => (
      <li key={i} className={d.when} data-tip={d.tip}>
        <div>
          {d.sports.length ? d.sports.slice(0, 3).map((s) => { const { color, Icon } = sportStyle(s); return <span key={s} className="badge" style={{ background: color }}><Icon size={18} aria-hidden="true" /></span>; })
            : <span className="badge rest" />}
        </div>
        <small aria-hidden="true">{d.label}</small><span className="sr-only">{d.tip}</span>
      </li>
    ))}
  </ol>
);

const Heat = ({ viz }: { viz: Viz<'heat'> }) => (
  <div className="chart">
    <div className="heat" aria-hidden="true">{viz.days.map((d, i) => <i key={i} data-level={Math.min(3, d.sports)} data-tip={d.tip} />)}</div>
    <div className="legend" aria-hidden="true"><span>Rest</span>{[0, 1, 2, 3].map((n) => <i key={n} data-level={n} />)}<span>3 sports</span></div>
    <Readout items={viz.days.filter((d) => d.sports).map((d) => d.tip)} />
  </div>
);

const TICKS = 22;
const Ticks = ({ items }: { items: { name: string; v: number; sport?: string }[] }) => {
  const max = Math.max(...items.map((i) => i.v));
  return (
    <ul className="ticks">
      {items.map((item) => (
        <li key={item.name}>
          <span>{item.name}</span><b>{fmt(item.v)}</b>
          <div aria-hidden="true" style={{ '--on': item.sport ? sportStyle(item.sport).color : undefined } as CSSProperties}>
            {Array.from({ length: TICKS }, (_, n) => <i key={n} className={n < Math.max(1, Math.round((item.v / max) * TICKS)) ? 'on' : ''} />)}
          </div>
        </li>
      ))}
    </ul>
  );
};

const HEAT = ['#4d5631', '#7d8f35', '#a9c443', '#d4f25a'];
function Body({ viz, rows }: { viz: Viz<'body'>; rows: number }) {
  const max = Math.max(...Object.values(viz.muscles));
  const data = Object.entries(viz.muscles).map(([m, v]) => ({ name: m, muscles: [m as Muscle], frequency: Math.max(1, Math.ceil((v / max) * HEAT.length)) }));
  const body = { data, highlightedColors: HEAT, bodyColor: '#42453a', style: { height: '100%' }, svgStyle: { height: '100%', width: 'auto', maxWidth: '100%' } };
  return (
    <div className="body">
      <div aria-hidden="true"><Model {...body} type="anterior" /><Model {...body} type="posterior" /></div>
      <Ticks items={viz.list.slice(0, rows)} />
    </div>
  );
}

const GAUGE = 45;
function Gauge({ viz, value, unit }: { viz: Viz<'gauge'>; value?: string; unit?: string }) {
  return (
    <div className="gauge" data-tip={viz.tip}>
      <svg viewBox="0 0 200 104" aria-hidden="true">
        {Array.from({ length: GAUGE }, (_, i) => {
          const share = i / (GAUGE - 1);
          return <line key={i} className={viz.share > 0 && share <= viz.share ? 'on' : viz.over && share <= viz.over ? 'over' : ''} x1="6" x2="22" y1="100" y2="100" transform={`rotate(${share * 180} 100 100)`} />;
        })}
      </svg>
      <p><strong>{value}</strong><span>{unit}</span></p>
      <div className="ends" aria-hidden="true"><span>{viz.from}</span><span>{viz.to}</span></div>
      <span className="sr-only">{viz.tip}</span>
    </div>
  );
}

const ACTIONS: Record<SourceName, string> = { hevy: 'Connect Hevy', strava: 'Connect Strava', samsung: 'Send watch backup', photo: 'Send scale photo' };
export type OnSource = (source: SourceName) => void;

export function Card({ block, name, order, onSource }: { block: Block; name: string; order: number; onSource: OnSource }) {
  const { viz, size } = block;
  const Icon = BLOCK_ICON[block.type];
  const gauge = viz.k === 'gauge';
  return (
    <SpotlightCard
      className={`glass card ${size} v-${viz.k}`} spotlightColor="#d4f25a" intensity={0.07} borderGlow={0.6} spotlightSize={300}
      style={{ '--spotlight-card-surface': 'var(--glass)', '--spotlight-card-border': 'var(--edge)', '--spotlight-card-shadow': 'var(--shadow)', viewTransitionName: name, '--order': order } as CSSProperties}
    >
      <header>
        <h2><span className="dot"><Icon size={15} aria-hidden="true" /></span>{block.label}</h2>
        {block.meta && <span className="meta">{block.meta}</span>}
      </header>
      {block.value && !gauge && <p className="value"><strong>{block.value}</strong> {block.unit}</p>}
      {(block.detail || block.stale) && (
        <div className="detail">
          {block.stale && <button type="button" onClick={() => onSource(block.stale!.source)}>{block.stale.text}. Update</button>}
          {block.detail && <p>{block.detail}</p>}
        </div>
      )}
      <div className="viz">
        {(viz.k === 'bars' || viz.k === 'dots') && <Columns viz={viz} dense={size === 'small'} />}
        {viz.k === 'steps' && <Steps viz={viz} dense={size === 'small'} />}
        {viz.k === 'matrix' && <Matrix viz={viz} />}
        {viz.k === 'days' && <Days viz={viz} />}
        {viz.k === 'heat' && <Heat viz={viz} />}
        {viz.k === 'body' && <Body viz={viz} rows={size === 'large' ? 8 : size === 'side' ? 3 : 5} />}
        {viz.k === 'ticks' && <Ticks items={viz.items} />}
        {viz.k === 'list' && <ul className="list">{viz.items.map((i, n) => <li key={n}><span>{i.name}</span><b>{i.value}</b></li>)}</ul>}
        {gauge && <Gauge viz={viz} value={block.value} unit={block.unit} />}
        {viz.k === 'text' && <p className="text">{viz.text}</p>}
        {viz.k === 'empty' && <button type="button" className="button" onClick={() => onSource(viz.source)}>{ACTIONS[viz.source]}</button>}
      </div>
    </SpotlightCard>
  );
}
