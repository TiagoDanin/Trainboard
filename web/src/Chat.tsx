import { ArrowUp, Camera, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { longDate, post, preparePhoto, talk, Unauthorized, type Photo, type RecordProposal, type RoutinesProposal, type Screen, type SetGroup, type State } from './api.ts';
import ShinyText from './bits/ShinyText.tsx';

const SUGGESTIONS = ['What should I train today?', 'Build a board for chest and shoulders', 'Add a page for my canoeing'];
const CHANGE_STEP: Record<string, string> = { queued: 'Starting the change', working: 'Writing the change', checking: 'Building and testing it' };

const Text = ({ children }: { children: string }) => (
  <p>{children.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</p>
);
const Shimmer = ({ text }: { text: string }) => <ShinyText text={text} color="#b7baae" shineColor="#ffffff" speed={1.6} />;

function useAnswer(id: number, onAnswer: () => Promise<void>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const answer = async (action: string, form?: HTMLFormElement) => {
    setBusy(true);
    setError('');
    try {
      await post('/api/proposal', { id, action, values: form && Object.fromEntries(new FormData(form)) });
      await onAnswer();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return { error, busy, answer };
}

const LOAD_KIND: Record<string, string> = { warmup: 'warm-up', failure: 'to failure', dropset: 'drop set' };
function setText(s: SetGroup) {
  const amount = [s.reps && `${s.reps}${s.reps_to && s.reps_to !== s.reps ? `–${s.reps_to}` : ''}`, s.meters && `${s.meters / 1000} km`, s.seconds && `${Math.round(s.seconds / 6) / 10} min`].filter(Boolean).join(', ');
  return [`${s.count > 1 || s.reps ? `${s.count} × ` : ''}${amount}`, s.weight_kg && `${s.weight_kg} kg`, LOAD_KIND[s.type]].filter(Boolean).join(' · ');
}

function RoutinesCard({ proposal, onAnswer }: { proposal: RoutinesProposal; onAnswer: () => Promise<void> }) {
  const { error, busy, answer } = useAnswer(proposal.id, onAnswer);
  return (
    <form className="proposal" onSubmit={(e) => { e.preventDefault(); void answer('send'); }}>
      <h3>Hevy routines</h3>
      <p>Open each one to check it before sending.</p>
      {proposal.data.routines.map((r) => (
        <details key={r.title}>
          <summary>{r.title}<small>{r.sent ? 'Already sent' : r.replaces ? `Replaces ${r.replaces.title}` : 'New routine'}</small></summary>
          <ul>{r.exercises.map((e, i) => <li key={i}>{e.name}{e.sets.map((s, j) => <small key={j}>{setText(s)}</small>)}{e.note && <small>{e.note}</small>}</li>)}</ul>
        </details>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="button" disabled={busy} onClick={() => void answer('discard')}>Discard</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Please wait' : 'Send to Hevy'}</button>
      </div>
    </form>
  );
}

function RecordCard({ proposal, kinds, onAnswer }: { proposal: RecordProposal; kinds: State['kinds']; onAnswer: () => Promise<void> }) {
  const { name, fields } = kinds[proposal.kind];
  const { date, source, sport, values } = proposal.data;
  const { error, busy, answer } = useAnswer(proposal.id, onAnswer);
  return (
    <form className="proposal" onSubmit={(e) => { e.preventDefault(); void answer('save', e.currentTarget); }}>
      <h3>{name}{sport && ` (${sport})`}, {longDate(date)}</h3>
      <p>Check before saving.{source !== 'manual' && ` Source: ${source}.`}</p>
      {Object.entries(values).map(([key, value]) => (
        <label key={key}><span>{fields[key].label}</span><input name={key} defaultValue={value} inputMode="decimal" autoComplete="off" /><span>{fields[key].unit}</span></label>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="button" disabled={busy} onClick={() => void answer('discard')}>Discard</button>
        <button type="submit" className="button primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}

type Props = {
  state: State; screen: Screen; open: boolean; askPhoto: number;
  onClose: () => void; onBoard: (screen?: string) => void; reload: () => Promise<void>; onSignOut: () => void;
};

export function Chat({ state, screen, open, askPhoto, onClose, onBoard, reload, onSignOut }: Props) {
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<Photo>();
  const [sent, setSent] = useState<{ text: string; photo?: Photo }>();
  const [answer, setAnswer] = useState('');
  const [step, setStep] = useState('');
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const busy = !!sent;
  const change = state.evolution.running;

  // Keyed on the last message, not the list, so polling during an app change does not pull the reader back down.
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [state.messages.at(-1)?.id, state.proposals.length, change?.status, sent, answer, step, error, open]);
  useEffect(() => { if (askPhoto) file.current?.click(); }, [askPhoto]);

  const attach = async (chosen: File | undefined) => {
    if (!chosen) return;
    setError('');
    try {
      setPhoto(await preparePhoto(chosen));
      field.current?.focus();
    } catch (e) { setError((e as Error).message); }
  };

  const send = async (message: string) => {
    const trimmed = message.trim();
    if (busy || (!trimmed && !photo)) return;
    setSent({ text: trimmed || 'Log the data in this photo.', photo });
    setText('');
    setPhoto(undefined);
    setError('');
    setAnswer('');
    setStep('Thinking');
    try {
      await talk({ text: trimmed, screen, photo }, (e) => {
        if (e.t === 'text') { setStep(''); setAnswer((a) => a + e.v); }
        if (e.t === 'step') setStep(e.v);
        if (e.t === 'board') onBoard(e.screen);
      });
      await reload();
    } catch (e) {
      if (e instanceof Unauthorized) return onSignOut();
      setError((e as Error).message);
      setText(trimmed);
      setPhoto(photo);
      await reload().catch(() => {});
    } finally {
      setSent(undefined);
      setAnswer('');
      setStep('');
    }
  };

  return (
    <aside className={open ? 'glass chat open' : 'glass chat'} aria-label="Conversation with the coach">
      <header>
        <h2>Coach</h2>
        <button type="button" className="icon phone-only" onClick={onClose} aria-label="Close conversation"><X size={20} /></button>
      </header>
      <div className="messages" aria-live="polite" aria-busy={busy}>
        {!state.messages.length && !busy && (
          <div className="start">
            <h3>Just ask</h3>
            <p>Ask about your training, change any page, add a new one or send a photo of your scale.</p>
            {SUGGESTIONS.map((s) => <button key={s} type="button" className="button" onClick={() => void send(s)}>{s}</button>)}
          </div>
        )}
        {state.messages.map((m) => (
          <div key={m.id} className={`message ${m.role}`}>{!!m.photo && <small><Camera size={14} aria-hidden="true" /> Photo sent</small>}<Text>{m.body}</Text></div>
        ))}
        {sent && (
          <div className="message athlete">
            {sent.photo && <img src={`data:${sent.photo.type};base64,${sent.photo.base64}`} alt="Photo sent" />}
            <Text>{sent.text}</Text>
          </div>
        )}
        {answer && <div className="message coach"><Text>{answer}</Text></div>}
        {step && <div className="thinking"><Shimmer text={step} /></div>}
        {!busy && state.proposals.map((p) => (p.kind === 'routines'
          ? <RoutinesCard key={p.id} proposal={p} onAnswer={reload} />
          : <RecordCard key={p.id} proposal={p} kinds={state.kinds} onAnswer={async () => { await reload(); onBoard(); }} />))}
        {change && (
          <div className="change">
            <h3>Changing the app</h3>
            <p>{change.request}</p>
            <Shimmer text={CHANGE_STEP[change.status] ?? 'Working'} />
            <p>This takes a few minutes. The page reloads when it is ready.</p>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div ref={end} />
      </div>
      <form
        className="composer" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(text); }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void attach(e.dataTransfer.files[0]); }}
      >
        {photo && (
          <div className="attachment">
            <img src={`data:${photo.type};base64,${photo.base64}`} alt="Photo attached" />
            <button type="button" className="icon" onClick={() => setPhoto(undefined)} aria-label="Remove photo"><X size={16} /></button>
          </div>
        )}
        <div>
          <button type="button" className="icon" onClick={() => file.current?.click()} aria-label="Attach photo" disabled={busy}><Camera size={20} /></button>
          <textarea
            ref={field} rows={1} value={text} placeholder="Talk to your coach" aria-label="Message" maxLength={4000}
            onChange={(e) => setText(e.target.value)} onPaste={(e) => { if (e.clipboardData.files[0]) { e.preventDefault(); void attach(e.clipboardData.files[0]); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }}
          />
          <button type="submit" className="icon send" aria-label="Send" disabled={busy || (!text.trim() && !photo)}><ArrowUp size={20} /></button>
        </div>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ''; }} />
      </form>
    </aside>
  );
}
