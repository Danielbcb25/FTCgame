import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { simModuleFor } from '../src/games/sim';
import { generateRoomCode } from '../src/net/roomCode';
import type { LiveRoom } from '../src/net/protocol';
import type { TournamentReply, TournamentRequest, TournamentRoom, TournamentView } from '../src/tournament/api';
import { act, cleanName, coerceTournament, newTournament, playable, sideOf, type TAction, type TEnv, type Tournament } from '../src/tournament/model';
import type { MatchOutcome } from './room';

/**
 * THE LAN SERVER'S TOURNAMENT — one at a time, for the people on this network.
 *
 * Only ever built when `LAN_MODE=1` (`index.ts`): it lists open rooms WITH their codes, which is
 * right for a room full of friends and exactly what the cloud server must never do.
 *
 * The bracket itself is `src/tournament/model.ts`. This adds the two things a server knows: who is
 * asking, and what score a room finished with.
 *
 *  • THE ORGANISER is whoever created it (a key their browser keeps) or anyone at the computer the
 *    server runs on, so losing the key is not losing the tournament.
 *  • A PLAYER is a token their browser keeps, so nobody can leave or play in another's name.
 *  • A SCORE comes from the room, matched by driver name. Drivers in each other's seats are
 *    swapped back; a line-up that is neither is not recorded, and the organiser types it.
 */

const ENV: TEnv = { random: Math.random, code: generateRoomCode };
const MAX_BODY = 4096;
/** a tournament left over from another day is not resumed */
const KEEP_MS = 24 * 3600 * 1000;

interface Caller {
  key?: string;
  token?: string;
  /** on the computer the server runs on, and not a web page from somewhere else */
  local: boolean;
}

type Driver = Pick<MatchOutcome['participants'][number], 'alliance' | 'handle'>;

export class LanTournament {
  private t: Tournament | null = null;
  private key = '';
  private seats = new Map<string, number>();

  constructor(
    /** where it is kept so restarting the server does not end it; null keeps it in memory */
    private readonly file: string | null = null,
    private readonly env: TEnv = ENV,
    private readonly urls: string[] = [],
  ) {
    if (!file || !existsSync(file)) return;
    try {
      const s = JSON.parse(readFileSync(file, 'utf8')) as { t?: unknown; key?: unknown; seats?: unknown; at?: unknown };
      const t = coerceTournament(s.t);
      if (!t || typeof s.key !== 'string' || typeof s.at !== 'number' || Date.now() - s.at > KEEP_MS) return;
      this.t = t;
      this.key = s.key;
      if (Array.isArray(s.seats)) this.seats = new Map(s.seats.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'number'));
    } catch (e) {
      console.warn('[torneio] o arquivo salvo não pôde ser lido:', (e as Error).message);
    }
  }

  private save(): void {
    if (!this.file) return;
    try {
      if (!this.t) {
        if (existsSync(this.file)) unlinkSync(this.file);
        return;
      }
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ t: this.t, key: this.key, seats: [...this.seats], at: Date.now() }));
      renameSync(tmp, this.file);
    } catch (e) {
      console.warn('[torneio] não foi possível salvar:', (e as Error).message);
    }
  }

  private organises(c: Caller): boolean {
    return c.local || (this.key !== '' && c.key === this.key);
  }

  view(c: Caller, rooms: TournamentRoom[] = []): TournamentView {
    return { lan: true, t: this.t, organiser: this.t !== null && this.organises(c), me: (c.token && this.t && this.seats.get(c.token)) || null, rooms, urls: this.urls };
  }

  /** one request. A string is the reason it was refused */
  handle(req: TournamentRequest, c: Caller): { key?: string; token?: string } | string {
    const boss = this.organises(c);
    const apply = (a: TAction): string | null => {
      if (!this.t) return 'Não há torneio aberto.';
      const next = act(this.t, a, this.env);
      if (typeof next === 'string') return next;
      this.t = next;
      this.save();
      return null;
    };
    switch (req?.k) {
      case 'create': {
        if (this.t && !boss) return 'Já existe um torneio nesta rede. Peça ao organizador para encerrá-lo.';
        if (!['liga', 'mata', 'ftc'].includes(req.format)) return 'Escolha um formato.';
        this.t = newTournament(req.name, req.format, Number(req.rounds), simModuleFor(req.game).id);
        this.key = randomBytes(12).toString('hex');
        this.seats.clear();
        this.save();
        return { key: this.key };
      }
      case 'close':
        if (!boss) return 'Só o organizador pode encerrar o torneio.';
        this.t = null;
        this.key = '';
        this.seats.clear();
        this.save();
        return {};
      case 'enter': {
        if (req.guest && !boss) return 'Só o organizador pode inscrever outra pessoa.';
        if (!req.guest && c.token && this.seats.has(c.token)) return 'Este aparelho já está inscrito.';
        const no = apply({ k: 'enter', name: req.name });
        if (no) return no;
        if (req.guest) return {};
        const token = randomBytes(12).toString('hex');
        this.seats.set(token, this.t!.players[this.t!.players.length - 1].id);
        this.save();
        return { token };
      }
      case 'leave': {
        const mine = c.token ? this.seats.get(c.token) : undefined;
        if (!boss && (mine === undefined || mine !== req.player)) return 'Você só pode cancelar a sua inscrição.';
        const no = apply({ k: 'leave', player: Number(req.player) });
        if (no) return no;
        for (const [tok, id] of this.seats) if (id === req.player) this.seats.delete(tok);
        this.save();
        return {};
      }
      case 'start':
      case 'score':
      case 'undo': {
        if (!boss) return 'Só o organizador pode fazer isso.';
        const no = apply(req.k === 'score' ? { k: 'score', match: req.match, red: req.red, blue: req.blue, by: 'mesa' } : req);
        return no ?? {};
      }
      default:
        return 'Pedido desconhecido.';
    }
  }

  /**
   * A ROOM FINISHED. Returns whether it was a tournament match and was recorded. Only the first
   * result of a match counts: a rematch in the same room is for fun, unless the match was a tie
   * that has to be decided. ⚠️ `room` arrives in the server's own lower case; the bracket holds codes
   * as people read them.
   */
  report(room: string, score: { red: number; blue: number }, drivers: readonly Driver[]): boolean {
    const t = this.t;
    const m = t?.matches.find((x) => x.room === room.toUpperCase() && playable(x));
    if (!t || !m) return false;
    let right = 0;
    let swapped = 0;
    for (const d of drivers) {
      const name = cleanName(d.handle).toLowerCase();
      const p = t.players.find((q) => q.name.toLowerCase() === name);
      const side = p ? sideOf(m, p.id) : null;
      if (!side) continue;
      if (side === d.alliance) right++;
      else swapped++;
    }
    if ((right > 0) === (swapped > 0)) {
      console.warn(`[torneio] sala ${room}: os pilotos não são os da partida; o organizador precisa lançar o placar`);
      return false;
    }
    const clamp = (v: number): number => Math.max(0, Math.min(9999, Math.round(v)));
    const red = clamp(swapped ? score.blue : score.red);
    const blue = clamp(swapped ? score.red : score.blue);
    const next = act(t, { k: 'score', match: m.id, red, blue, by: 'sala' }, this.env);
    if (typeof next === 'string') return false;
    this.t = next;
    this.save();
    return true;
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

/** GET and POST `/api/tournament` */
export function handleTournament(req: IncomingMessage, res: ServerResponse, lan: LanTournament, rooms: () => TournamentRoom[]): void {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-torneio-chave, x-torneio-jogador',
    'cache-control': 'no-store',
  };
  const say = (code: number, body: TournamentReply | TournamentView): void => {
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
  if (req.method === 'GET') return say(200, lan.view(who, rooms()));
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
    let ask: TournamentRequest;
    try {
      ask = JSON.parse(body) as TournamentRequest;
    } catch {
      return say(400, { error: 'Pedido inválido.' });
    }
    const got = lan.handle(ask, who);
    if (typeof got === 'string') return say(409, { error: got });
    say(200, { ...got, view: lan.view({ ...who, key: got.key ?? who.key, token: got.token ?? who.token }, rooms()) });
  });
}
