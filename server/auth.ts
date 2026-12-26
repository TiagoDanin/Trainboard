import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Vault } from './db.ts';
import { DAY } from './util.ts';

const SESSION = 30 * DAY;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function checkPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, 'hex'));
}

function sign(vault: Vault, text: string) {
  let key = vault.get('session');
  if (!key) vault.set('session', (key = randomBytes(32).toString('hex')));
  // Binding to the password hash ends every session when the password changes.
  return createHmac('sha256', key + vault.get('password')).update(text).digest('base64url');
}

export function createToken(vault: Vault, purpose: string, ttl = SESSION) {
  const body = `${purpose}.${Date.now() + ttl}`;
  return `${body}.${sign(vault, body)}`;
}

export function checkToken(vault: Vault, purpose: string, token: string | undefined) {
  const [kind, expires, mac] = token?.split('.') ?? [];
  if (kind !== purpose || !mac || Number(expires) < Date.now()) return false;
  const expected = Buffer.from(sign(vault, `${kind}.${expires}`));
  const given = Buffer.from(mac);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const cookie = (token: string, secure: boolean) =>
  `trainboard=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION / 1000 : 0}${secure ? '; Secure' : ''}`;

export const isLoggedIn = (vault: Vault, req: IncomingMessage) =>
  checkToken(vault, 'session', /(?:^|;\s*)trainboard=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]);
