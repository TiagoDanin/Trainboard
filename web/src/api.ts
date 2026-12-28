import type { Block, Hero, Page, SourceName, Theme } from '../../server/blocks.ts';
import type { CoachEvent, Photo } from '../../server/coach.ts';
import type { RecordData } from '../../server/records.ts';
import type { RoutinesData, SetGroup } from '../../server/routines.ts';

export type { SetGroup, Block, CoachEvent, Hero, Page, Photo, SourceName, Theme };
/** The id of a page; the coach can add pages, so the list only exists in the state. */
export type Screen = string;
export type Board = { screen: Screen; name: string; theme: Theme; hero: Hero; byCoach: boolean; blocks: Block[] };
export type Evolution = { enabled: boolean; running: { id: number; request: string; status: string } | null; last: { id: number; summary: string } | null };
export type Message = { id: number; role: 'athlete' | 'coach'; body: string; photo: number };
export type RecordProposal = { id: number; kind: 'measurement' | 'day' | 'activity'; data: RecordData };
export type RoutinesProposal = { id: number; kind: 'routines'; data: RoutinesData };
export type Proposal = RecordProposal | RoutinesProposal;
type Source = { connected?: boolean; until?: string | null };
/** A source the coach added: a file in server/connectors/. */
export type Connector = {
  id: string; name: string; help: string; kind: 'key' | 'oauth' | 'file'; accept?: string; fields: { name: string; label: string; hidden?: boolean }[];
  connected: boolean; filled: boolean; synced: string | null;
};
export type State = {
  sources: Record<'hevy' | 'samsung' | 'apple' | 'scale' | 'bedrock', Source>;
  connectors: Connector[];
  messages: Message[];
  proposals: Proposal[];
  pages: Page[];
  evolution: Evolution;
  kinds: Record<string, { name: string; fields: Record<string, { label: string; unit: string }> }>;
};

export class Unauthorized extends Error {}

async function request(path: string, init?: RequestInit) {
  const res = await fetch(path, init).catch(() => { throw new Error('No connection to the server. Check your internet and try again.'); });
  if (res.ok) return res;
  const { error } = await res.json().catch(() => ({ error: 'Something failed on the server. Try again.' }));
  throw res.status === 401 ? new Unauthorized(error) : new Error(error);
}

export const get = async <T>(path: string): Promise<T> => (await request(path)).json();

export async function post<T = Record<string, never>>(path: string, body: unknown = {}): Promise<T> {
  const raw = body instanceof Blob;
  const res = await request(path, { method: 'POST', body: raw ? body : JSON.stringify(body), headers: { 'content-type': raw ? 'application/zip' : 'application/json' } });
  return res.status === 204 ? ({} as T) : res.json();
}

const DROPPED = 'The connection dropped during the answer. Try again.';

export async function talk(body: { text: string; screen: Screen; photo?: Photo }, on: (e: CoachEvent) => void) {
  const res = await request('/api/chat', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let finished = false;
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Error(DROPPED); });
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line) as CoachEvent;
      if (event.t === 'error') throw new Error(event.v);
      if (event.t === 'done') finished = true;
      on(event);
    }
  }
  if (!finished) throw new Error(DROPPED);
}

const MAX_SIDE = 1568;
/** Phone photos are far larger than the model needs, so they are shrunk before leaving the browser. */
export async function preparePhoto(file: File): Promise<Photo> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Could not open this image. Send a JPG, PNG or WebP.'); });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { type: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', 0.88).split(',')[1] };
}

export const longDate = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
