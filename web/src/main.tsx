import {
  Activity, Bike, CalendarDays, Database, Dumbbell, Flag, Footprints, HeartPulse, House, Layers, MessageCircle, Moon, Mountain, PersonStanding, Percent, Sailboat,
  Salad, Scale, Target, Timer, Trophy, Undo2, Volleyball, type LucideIcon,
} from 'lucide-react';
import { StrictMode, useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/urbanist';
import { get, post, Unauthorized, type Board, type Page, type Screen, type State, type Theme } from './api.ts';
import { Card, Tooltip } from './Blocks.tsx';
import { Chat } from './Chat.tsx';
import { Sources } from './Sources.tsx';
import './styles.css';

const PAGE_ICON: Record<Page['icon'], LucideIcon> = {
  house: House, dumbbell: Dumbbell, activity: Activity, person: PersonStanding, heart: HeartPulse, moon: Moon, sailboat: Sailboat, bike: Bike, footprints: Footprints,
  timer: Timer, trophy: Trophy, flag: Flag, scale: Scale, salad: Salad, calendar: CalendarDays, target: Target, volleyball: Volleyball, mountain: Mountain,
};
const CHIP: Record<string, LucideIcon> = { dumbbell: Dumbbell, layers: Layers, trophy: Trophy, activity: Activity, timer: Timer, percent: Percent, moon: Moon };
const POLL = 4000;
const SOURCES = 'sources';

const Logo = () => <span className="logo"><img src="/icon.svg" alt="" width="34" height="34" />Trainboard</span>;
const Photo = ({ theme }: { theme: Theme }) => <div className={`photo ${theme}`} style={{ backgroundImage: `url(/${theme}.webp)` }} aria-hidden="true" />;

function Login({ onEnter }: { onEnter: () => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get('password');
    setBusy(true);
    setError('');
    try {
      await post('/api/login', { password });
      onEnter();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  };
  return (
    <main className="login">
      <Photo theme="today" />
      <form onSubmit={submit}>
        <Logo />
        <h1>Your training, with a coach beside it</h1>
        <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required autoFocus aria-invalid={!!error} aria-describedby={error ? 'login-error' : undefined} /></label>
        {error && <p className="error" id="login-error" role="alert">{error}</p>}
        <button type="submit" className="button primary" disabled={busy}>Sign in</button>
      </form>
    </main>
  );
}

/** How many panels fit beside the headline; the others go to the grid. The first query is also in styles.css. */
const TWO = matchMedia('(min-width: 1300px)');
const FOUR = matchMedia('(min-width: 2200px)');
const readSlots = () => (FOUR.matches ? 4 : TWO.matches ? 2 : 1);
const watchSlots = (changed: () => void) => {
  for (const query of [TWO, FOUR]) query.addEventListener('change', changed);
  return () => { for (const query of [TWO, FOUR]) query.removeEventListener('change', changed); };
};

const readHash =(): Screen => location.hash.slice(1);

function App() {
  const [inside, setInside] = useState<boolean>();
  const [state, setState] = useState<State>();
  const [hash, setHash] = useState<Screen>(readHash);
  const [board, setBoard] = useState<Board>();
  const [error, setError] = useState('');
  const [chat, setChat] = useState(false);
  const [askPhoto, setAskPhoto] = useState(0);
  const slots = useSyncExternalStore(watchSlots, readSlots);
  const nav = useRef<HTMLElement>(null);
  // Sources is a page of the app itself, so it has no board: "screen" stays empty there.
  const sources = hash === SOURCES;
  const first = state?.pages[0]?.id ?? '';
  const screen = sources ? '' : state?.pages.find((p) => p.id === hash)?.id ?? first;
  const current = useRef(screen);
  current.current = screen;

  const fail = useCallback((e: unknown) => {
    if (e instanceof Unauthorized) setInside(false);
    else setError((e as Error).message);
  }, []);

  // Cards keep their identity across layouts, so the browser can glide them to the place the coach chose.
  const show = useCallback((next: Board) => {
    if (next.screen !== current.current) return;
    const apply = () => { setBoard(next); setError(''); };
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
    // A newer transition skips this one and rejects "ready"; the board is applied either way.
    document.startViewTransition(() => flushSync(apply)).ready.catch(() => {});
  }, []);

  const loadBoard = useCallback(async () => {
    if (!current.current) return;
    try { show(await get<Board>(`/api/board?screen=${encodeURIComponent(current.current)}`)); } catch (e) { fail(e); }
  }, [show, fail]);

  const loadState = useCallback(async () => {
    setState(await get<State>('/api/state'));
    setInside(true);
  }, []);

  // The coach may have just created the page, so the list is refreshed before going there.
  const openBoard = useCallback(async (target?: string) => {
    try {
      await loadState();
      if (target && target !== current.current) location.hash = target;
      else await loadBoard();
    } catch (e) { fail(e); }
  }, [loadState, loadBoard, fail]);

  useEffect(() => {
    loadState().catch(fail);
    const connected = new URLSearchParams(location.search).get('connected');
    if (connected) {
      history.replaceState(null, '', location.pathname + location.hash);
      if (connected === 'error') setError('The source was not connected. Check its details below and authorize again.');
    }
    const onHash = () => setHash(readHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, [loadState, fail]);

  useEffect(() => { if (inside && screen) void loadBoard(); }, [inside, screen, loadBoard]);
  // The other photos are fetched early so that changing pages never flashes an empty background.
  useEffect(() => { if (inside) for (const theme of ['today', 'strength', 'cardio', 'body']) new Image().src = `/${theme}.webp`; }, [inside]);
  useEffect(() => { nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [screen, inside]);

  const changing = !!state?.evolution.running;
  useEffect(() => {
    if (!changing) return;
    const timer = setInterval(async () => {
      // The server restarts to load a new version, so a failed poll is expected and simply tried again.
      const next = await get<State>('/api/state').catch(() => null);
      if (!next) return;
      if (next.evolution.running) setState(next);
      else location.reload();
    }, POLL);
    return () => clearInterval(timer);
  }, [changing]);

  if (inside === false) return <Login onEnter={() => loadState().catch(fail)} />;
  if (!state) return error ? <main className="login"><form onSubmit={(e) => { e.preventDefault(); location.reload(); }}><p className="error" role="alert">{error}</p><button type="submit" className="button">Try again</button></form></main> : <main className="login" aria-busy="true" />;

  const seen: Record<string, number> = {};
  const sendPhoto = () => { setChat(true); setAskPhoto((x) => x + 1); };
  let panels = 0;
  const cards = board?.blocks.map((block, i) => {
    const n = (seen[block.type] = (seen[block.type] ?? 0) + 1);
    const side = block.size === 'side' && ++panels <= slots;
    return {
      side,
      card: (
        <Card
          key={`${board.screen}-${block.type}-${n}`} block={block.size === 'side' && !side ? { ...block, size: 'wide' } : block}name={`b-${block.type}-${n}`} order={i}
          onSource={(source) => { if (source === 'photo') sendPhoto(); else location.hash = SOURCES; }}
        />
      ),
    };
  }) ?? [];
  const hero = board?.hero;
  return (
    <>
      <Photo key={board?.theme} theme={board?.theme ?? 'today'} />
      <main className={sources ? 'stage settings' : 'stage'}>
        <div className="topbar">
          <Logo />
          <nav ref={nav} className="glass" aria-label="Pages">
            <div onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY; }}>
              {state.pages.map(({ id, name, icon }) => {
                const Icon = PAGE_ICON[icon] ?? Activity;
                return <a key={id} href={`#${id}`} aria-current={screen === id ? 'page' : undefined}><Icon size={18} aria-hidden="true" /><span>{name}</span></a>;
              })}
            </div>
            <a href={`#${SOURCES}`} aria-current={sources ? 'page' : undefined}><Database size={18} aria-hidden="true" /><span>Sources</span></a>
            <button type="button" className="phone-only" onClick={() => setChat(true)}><MessageCircle size={18} aria-hidden="true" /><span>Coach</span></button>
          </nav>
        </div>
        {sources && error && <p className="error" role="alert">{error}</p>}
        {sources ? <Sources state={state} onPhoto={sendPhoto} onChange={() => openBoard()} onSignOut={() => setInside(false)} /> : <>
        <section className="hero">
          <div>
            <h1>{hero?.title ?? '\u00a0'}</h1>
            {hero?.value && <p className="big"><strong>{hero.value}</strong><span>{hero.unit}</span> <small>{hero.caption}</small></p>}
            {!!hero?.chips.length && <ul className="chips">{hero.chips.map(({ icon, text }) => { const Icon = CHIP[icon] ?? Activity; return <li key={text}><Icon size={16} aria-hidden="true" />{text}</li>; })}</ul>}
            {board?.byCoach && <button type="button" className="button" onClick={() => post<Board>('/api/board/undo', { screen }).then(show, fail)}><Undo2 size={17} aria-hidden="true" />Undo</button>}
            {error && <p className="error" role="alert">{error} <button type="button" className="button" onClick={() => { setError(''); void loadBoard(); }}>Try again</button></p>}
          </div>
          {cards.filter((c) => c.side).map((c) => c.card)}
        </section>
        <section className="grid" aria-label="Blocks" aria-busy={!board}>
          {cards.filter((c) => !c.side).map((c) => c.card)}
          {board && !cards.length && <p className="blank">This page is empty. Ask the coach to fill it.</p>}
        </section>
        </>}
      </main>
      <Chat
        state={state} screen={screen || first}open={chat} askPhoto={askPhoto} onClose={() => setChat(false)}
        onBoard={(target) => void openBoard(target)} reload={loadState} onSignOut={() => setInside(false)}
      />
      <Tooltip />
    </>
  );
}

createRoot(document.getElementById('app')!).render(<StrictMode><App /></StrictMode>);
