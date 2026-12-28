import { useState, type FormEvent, type ReactNode } from 'react';
import { longDate, post, type State } from './api.ts';

const until = (iso?: string | null) => (iso ? `Data until ${longDate(iso)}` : 'No data');

type Send = (form: HTMLFormElement) => Promise<string | void>;

/** Waits for the server to go down and come back after it swaps versions. */
async function restarted() {
  const pause = () => new Promise((r) => setTimeout(r, 1500));
  await pause();
  for (let i = 0; i < 20; i++) {
    if (await fetch('/api/state').then((r) => r.ok, () => false)) return;
    await pause();
  }
}

function Source({ title, status, help, action, disabled, onSend, children }: { title: string; status: string; help: ReactNode; action: string; disabled?: boolean; onSend: Send; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setNotice(undefined);
    try {
      const text = await onSend(form);
      if (text) { setNotice({ error: false, text }); form.reset(); }
    } catch (problem) { setNotice({ error: true, text: (problem as Error).message }); }
    setBusy(false);
  };
  return (
    <form className="glass source" onSubmit={submit}>
      <header><h2>{title}</h2><span>{status}</span></header>
      <p>{help}</p>
      {children}
      {notice && <p className={notice.error ? 'error' : 'success'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <button type="submit" className="button" disabled={busy || disabled}>{busy ? 'Please wait' : action}</button>
    </form>
  );
}

const Field = ({ name, label, hidden, required }: { name: string; label: string; hidden?: boolean; required?: boolean }) => (
  <label className="field"><span>{label}</span><input name={name} type={hidden ? 'password' : 'text'} autoComplete="off" spellCheck={false} required={required} /></label>
);

const read = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? '');

export function Sources({ state, onPhoto, onChange, onSignOut }: { state: State; onPhoto: () => void; onChange: () => Promise<void>; onSignOut: () => void }) {
  const [problem, setProblem] = useState('');
  const { hevy, samsung, apple, scale, bedrock } = state.sources;
  const { evolution } = state;
  const custom = state.pages.filter((p) => !p.builtin);
  const send = async (path: string, body: unknown) => {
    const { summary } = await post<{ summary?: string }>(path, body);
    await onChange();
    return summary ?? 'Saved';
  };
  return (
    <section className="sources">
      <header>
        <h1>Data sources</h1>
        <button type="button" className="button" onClick={async () => { await post('/api/logout').catch(() => {}); onSignOut(); }}>Sign out</button>
      </header>
      <div>
        <Source
          title="Hevy" status={until(hevy.until)} action={hevy.connected ? 'Sync now' : 'Connect and import'}
          help={<>Strength sessions with sets, loads and reps. The key is in <a href="https://hevy.com/settings?developer" target="_blank" rel="noreferrer">Hevy, Settings, Developer</a>.</>}
          onSend={(f) => send('/api/sources/hevy', { key: read(f, 'key') })}
        >
          <Field name="key" label={hevy.connected ? 'Replace the key (optional)' : 'API key'} hidden required={!hevy.connected} />
        </Source>
        <Source
          title="Samsung Health" status={until(samsung.until)} action="Send backup"
          help="Sleep, steps, heart rate, water and volleyball. In the app: Settings, Download personal data. Send the whole .zip."
          onSend={(f) => send('/api/sources/samsung', new FormData(f).get('zip'))}
        >
          <label className="field"><span>.zip file</span><input name="zip" type="file" accept=".zip,application/zip" required /></label>
        </Source>
        <Source
          title="Apple Health" status={until(apple.until)} action="Send export"
          help="Sleep, steps, heart rate, water, weight and workouts. In the Health app: your photo, Export All Health Data. Send the whole .zip."
          onSend={(f) => send('/api/sources/apple', new FormData(f).get('zip'))}
        >
          <label className="field"><span>.zip file</span><input name="zip" type="file" accept=".zip,application/zip" required /></label>
        </Source>
        <section className="glass source">
          <header><h2>Scale</h2><span>{until(scale.until)}</span></header>
          <p>Send the photo in the chat. The coach reads the numbers and you check them before saving.</p>
          <button type="button" className="button" onClick={onPhoto}>Send scale photo</button>
        </section>
        {state.connectors.map((c) => (
          <Source
            key={c.id} title={c.name} status={c.synced ? `Synced ${longDate(c.synced)}` : 'No data'}
            action={c.kind === 'file' ? 'Import file' : c.connected ? 'Sync now' : c.kind === 'oauth' ? `Authorize on ${c.name}` : 'Connect and import'}
            help={<>{c.help}{c.kind === 'oauth' && !c.connected && <> The callback address is <b>{location.origin}/api/connectors/callback</b>.</>}</>}
            onSend={async (f) => {
              const file = new FormData(f).get('file');
              const values = file instanceof File ? { text: await file.text() } : Object.fromEntries(c.fields.map(({ name }) => [name, read(f, name)]));
              const { authorize, summary } = await post<{ authorize?: string; summary?: string }>('/api/connectors', { source: c.id, values });
              if (authorize) return void location.assign(authorize);
              await onChange();
              return summary;
            }}
          >
            {c.kind === 'file' && <label className="field"><span>Exported file</span><input name="file" type="file" accept={c.accept} required /></label>}
            {!c.connected && c.fields.map((field) => <Field key={field.name} {...field} required={!c.filled} />)}
          </Source>
        ))}
        {evolution.enabled && (
          <section className="glass source">
            <header><h2>Another source</h2><span>Ask the coach</span></header>
            <p>Oura, Whoop, Intervals.icu or another app you use. Say “Connect my Oura”: the coach writes the connector, tests it, and it shows up here. The service needs an API or a file you can export.</p>
          </section>
        )}
        <section className="glass source">
          <header><h2>Amazon Bedrock</h2><span>{bedrock.connected ? 'Connected' : 'Not connected'}</span></header>
          <p>
            {bedrock.connected ? 'The coach runs on GLM 4.7 Flash, reads photos with Qwen3 VL and changes the app with GLM 4.7, all in your AWS account.'
              : <>This is what powers the coach. In the <a href="https://fly.io/dashboard" target="_blank" rel="noreferrer">Fly dashboard</a>, open Sprites, Connectors, add Amazon Bedrock and allow this Sprite.</>}
          </p>
        </section>
        {(evolution.enabled || evolution.last) && (
          <Source
            title="App changes" status={evolution.running ? 'Changing now' : evolution.last ? 'Live' : 'None yet'} action="Undo last change" disabled={!evolution.last || !!evolution.running}
            help={evolution.last?.summary ?? 'Ask the coach for a widget or a feature that does not exist yet. It writes the code, tests it and puts it live.'}
            onSend={async () => {
              if (!confirm('Undo the last app change? The page reloads with the previous version.')) return;
              await post('/api/app/undo');
              await restarted();
              location.reload();
            }}
          />
        )}
        {custom.length > 0 && (
          <section className="glass source">
            <header><h2>Your pages</h2></header>
            <ul>
              {custom.map((p) => (
                <li key={p.id}>
                  <span>{p.name}</span>
                  <button
                    type="button" className="button" aria-label={`Delete the page ${p.name}`}
                    onClick={async () => {
                      if (!confirm(`Delete the page ${p.name}? Your data stays.`)) return;
                      setProblem('');
                      try { await post('/api/pages/delete', { id: p.id }); await onChange(); } catch (e) { setProblem((e as Error).message); }
                    }}
                  >Delete</button>
                </li>
              ))}
            </ul>
            {problem && <p className="error" role="alert">{problem}</p>}
          </section>
        )}
      </div>
    </section>
  );
}
