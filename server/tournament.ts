import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { Caller, DeskStore, Granted } from '../src/net/desk';
import type { LiveRoom } from '../src/net/protocol';
import type { TournamentRoom } from '../src/tournament/api';
import { TournamentDesk } from '../src/tournament/desk';
import type { TEnv } from '../src/tournament/model';

/**
 * WHAT THE LAN SERVER KEEPS FOR ITS NETWORK: one tournament (`src/tournament/desk.ts`) and one
 * shared career (`src/league/desk.ts`), each in a file, over HTTP.
 *
 * Only ever built when `LAN_MODE=1` (`index.ts`): it lists open rooms WITH their codes, which is
 * right for a room full of friends and exactly what the cloud server must never do.
 */

/** a tournament left over from another day is not resumed */
const KEEP_MS = 24 * 3600 * 1000;
const MAX_BODY = 4096;

/** a desk kept in one file, so restarting the server does not end it. `keepMs` 0 keeps it for good */
export function fileStore(file: string, keepMs = 0): DeskStore {
  return {
    load() {
      if (!existsSync(file)) return null;
      try {
        const s = JSON.parse(readFileSync(file, 'utf8')) as { at?: unknown };
        return typeof s.at === 'number' && (keepMs === 0 || Date.now() - s.at <= keepMs) ? s : null;
      } catch (e) {
        console.warn('[lan] o arquivo salvo não pôde ser lido:', (e as Error).message);
        return null;
      }
    },
    save(data) {
      try {
        if (!data) {
          if (existsSync(file)) unlinkSync(file);
          return;
        }
        writeFileSync(`${file}.tmp`, JSON.stringify({ ...data, at: Date.now() }));
        renameSync(`${file}.tmp`, file);
      } catch (e) {
        console.warn('[lan] não foi possível salvar:', (e as Error).message);
      }
    },
  };
}

export class LanTournament extends TournamentDesk {
  /** `file` null keeps it in memory */
  constructor(file: string | null = null, env?: TEnv, urls: string[] = []) {
    super({ store: file ? fileStore(file, KEEP_MS) : undefined, env, urls });
  }
}

/** VirtualBox, VMware and Hyper-V adapters: a private address that no other computer can reach */
const VIRTUAL_MAC = /^(0a:00:27|08:00:27|00:50:56|00:0c:29|00:05:69|00:15:5d)/i;

/** this computer's addresses on its networks: home and school ranges first, virtual adapters last */
export function lanUrls(port: string, nets: ReturnType<typeof networkInterfaces> = networkInterfaces()): string[] {
  const all = Object.values(nets).flatMap((l) => (l ?? []).filter((a) => a.family === 'IPv4' && !a.internal));
  const virtual = new Set(all.filter((a) => VIRTUAL_MAC.test(a.mac)).map((a) => a.address));
  const own = all.map((a) => a.address);
  const near = (a: string): number => (virtual.has(a) ? 4 : /^192\.168\./.test(a) ? 0 : /^10\./.test(a) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 3);
  return own.sort((a, b) => near(a) - near(b)).map((a) => `http://${a}:${port}`);
}

const LOOPBACK = /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/;

/** a request from this machine's own screen: loopback, and not a page of another site open on it */
export function isLocalCaller(req: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }): boolean {
  if (!LOOPBACK.test(req.socket.remoteAddress ?? '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export const roomOf = (l: Omit<TournamentRoom, 'live'>, live: LiveRoom | null): TournamentRoom => ({
  code: l.code.toUpperCase(),
  players: l.players,
  capacity: l.capacity,
  game: l.game,
  joinable: l.joinable,
  state: l.state,
  live: live ? { phase: live.phase, timeLeft: live.timeLeft, score: live.score, names: live.players.map((p) => ({ name: p.name, alliance: p.alliance })) } : null,
});

/** GET and POST for one desk: `/api/tournament`, `/api/league` */
export function handleDesk<R>(
  req: IncomingMessage,
  res: ServerResponse,
  lan: { view(c: Caller, rooms?: TournamentRoom[]): object; handle(r: R, c: Caller): Granted | string },
  rooms?: () => TournamentRoom[],
): void {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-torneio-chave, x-torneio-jogador',
    'cache-control': 'no-store',
  };
  const say = (code: number, body: object): void => {
    res.writeHead(code, { ...cors, 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const one = (h: string | string[] | undefined): string | undefined => (typeof h === 'string' && h !== '' ? h.slice(0, 64) : undefined);
  const who: Caller = { key: one(req.headers['x-torneio-chave']), token: one(req.headers['x-torneio-jogador']), local: isLocalCaller(req) };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  if (req.method === 'GET') return say(200, lan.view(who, rooms?.()));
  if (req.method !== 'POST') return say(405, { error: 'Método não aceito.' });
  let body = '';
  let over = false;
  req.on('data', (c: Buffer) => {
    if (over) return;
    body += c.toString('utf8');
    if (body.length <= MAX_BODY) return;
    over = true;
    body = '';
    say(413, { error: 'Pedido grande demais.' });
    req.destroy();
  });
  req.on('error', () => undefined);
  req.on('end', () => {
    if (over) return;
    let ask: R;
    try {
      ask = JSON.parse(body) as R;
    } catch {
      return say(400, { error: 'Pedido inválido.' });
    }
    const got = lan.handle(ask, who);
    if (typeof got === 'string') return say(409, { error: got });
    say(200, { ...got, view: lan.view({ ...who, key: got.key ?? who.key, token: got.token ?? who.token }, rooms?.()) });
  });
}
