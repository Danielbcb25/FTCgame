import type { GameId } from '../games/types';

/**
 * A TOURNAMENT — who plays whom, and who won, as plain JSON and pure functions.
 *
 * The LAN server and a browser with no server run the SAME reducer (`act`): the server adds who may
 * ask for what and the scores its rooms report, the browser keeps the state on the device. Chance
 * and room codes come in from the caller, so a tournament can be replayed in a test.
 *
 * Three formats, all of single matches:
 *  • liga:   1v1, everybody against everybody
 *  • mata:   1v1 single elimination, byes to the first who entered
 *  • ftc:    2v2 with partners that change every round, then 1st+4th against 2nd+3rd
 *
 * Ranking is wins 2, tie 1, per match played (some play one match more in `ftc`), then the
 * alliance's own points, as FTC orders a qualification table: score, not margin.
 */

export type TFormat = 'liga' | 'mata' | 'ftc';
export type TSide = 'red' | 'blue';

export interface TPlayer {
  id: number;
  name: string;
}

export interface TMatch {
  id: number;
  /** the round, 0-based; the final of `ftc` is one past its rounds */
  round: number;
  /** player ids; empty while a knockout slot waits for an earlier match */
  red: number[];
  blue: number[];
  score: Record<TSide, number> | null;
  /** reported by the room, or typed by the organiser */
  by: 'sala' | 'mesa' | null;
  /** ties replayed, where somebody has to go through */
  ties: number;
  /** the room this match is played in */
  room: string;
  /** knockout: where the winner goes */
  to: { match: number; side: TSide } | null;
  /** somebody has to win it */
  knockout: boolean;
}

export interface Tournament {
  v: 1;
  /** changes with every action, so a poller knows whether anything did */
  rev: number;
  name: string;
  /** the season every match is played in */
  game: GameId;
  format: TFormat;
  /** `ftc`: matches per player before the final */
  rounds: number;
  phase: 'inscricao' | 'jogando' | 'fim';
  players: TPlayer[];
  nextId: number;
  matches: TMatch[];
  champions: number[];
}

export type TAction =
  | { k: 'enter'; name: string }
  | { k: 'leave'; player: number }
  | { k: 'start' }
  | { k: 'score'; match: number; red: number; blue: number; by?: 'sala' | 'mesa' }
  /** take a result back, with everything that was decided by it */
  | { k: 'undo'; match: number };

export const T_MAX_PLAYERS = 16;
export const T_NAME_MAX = 24;
export const T_ROUNDS_MAX = 5;
export const T_SCORE_MAX = 9999;
export const T_MIN: Record<TFormat, number> = { liga: 2, mata: 2, ftc: 4 };

export interface TEnv {
  /** 0..1 */
  random: () => number;
  code: () => string;
}

/** a name as it is shown: one line, trimmed, short. '' when nothing is left */
// eslint-disable-next-line no-control-regex
export const cleanName = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, T_NAME_MAX) : '');

export function newTournament(name: string, format: TFormat, rounds: number, game: GameId): Tournament {
  const r = Number.isFinite(rounds) ? Math.round(rounds) : 3;
  return {
    v: 1,
    rev: 1,
    name: cleanName(name) || 'Torneio',
    game,
    format,
    rounds: Math.max(1, Math.min(T_ROUNDS_MAX, r)),
    phase: 'inscricao',
    players: [],
    nextId: 1,
    matches: [],
    champions: [],
  };
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function shuffled<T>(xs: readonly T[], random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const blank = (id: number, round: number, red: number[], blue: number[], code: string, knockout = false): TMatch => ({
  id,
  round,
  red,
  blue,
  score: null,
  by: null,
  ties: 0,
  room: code,
  to: null,
  knockout,
});

/** the circle method: every pair once, nobody twice in a round, sides alternating */
function league(ids: number[], code: () => string): TMatch[] {
  const seats: (number | null)[] = ids.length % 2 === 0 ? [...ids] : [...ids, null];
  const n = seats.length;
  const out: TMatch[] = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = seats[i];
      const b = seats[n - 1 - i];
      if (a !== null && b !== null) out.push(blank(out.length, r, (r + i) % 2 === 0 ? [a] : [b], (r + i) % 2 === 0 ? [b] : [a], code()));
    }
    seats.splice(1, 0, seats.pop()!);
  }
  return out;
}

/** the bracket's first round by seed (1 v 8, 4 v 5, …), so byes and early favourites spread out */
function seedOrder(size: number): number[] {
  let o = [0];
  while (o.length < size) o = o.flatMap((s) => [s, o.length * 2 - 1 - s]);
  return o;
}

function knockout(ids: number[], code: () => string): TMatch[] {
  let size = 2;
  while (size < ids.length) size *= 2;
  const order = seedOrder(size).map((s) => ids[s] ?? null);
  const out: TMatch[] = [];
  // each slot is a player already through (a bye), or the match whose winner fills it
  let slots: ({ player: number } | { match: number })[] = [];
  for (let i = 0; i < size; i += 2) {
    const a = order[i];
    const b = order[i + 1];
    if (a !== null && b !== null) {
      out.push(blank(out.length, 0, [a], [b], code(), true));
      slots.push({ match: out.length - 1 });
    } else slots.push({ player: (a ?? b)! });
  }
  for (let round = 1; slots.length > 1; round++) {
    const next: typeof slots = [];
    for (let i = 0; i < slots.length; i += 2) {
      const m = blank(out.length, round, [], [], code(), true);
      out.push(m);
      (['red', 'blue'] as const).forEach((side, k) => {
        const s = slots[i + k];
        if ('player' in s) m[side] = [s.player];
        else out[s.match].to = { match: m.id, side };
      });
      next.push({ match: m.id });
    }
    slots = next;
  }
  return out;
}

/** 2v2 rounds: whoever has played least plays next, with the partner they have had least */
function pairs(ids: number[], rounds: number, code: () => string, random: () => number): TMatch[] {
  const played = new Map(ids.map((i) => [i, 0]));
  const met = new Map<string, number>();
  const key = (a: number, b: number): string => `${Math.min(a, b)}-${Math.max(a, b)}`;
  const n = (k: string): number => met.get(k) ?? 0;
  const out: TMatch[] = [];
  while ([...played.values()].some((v) => v < rounds)) {
    const queue = shuffled(ids, random).sort((a, b) => played.get(a)! - played.get(b)!);
    const four = queue.slice(0, 4);
    const [a, b, c, d] = four;
    const splits: [number, number, number, number][] = [
      [a, b, c, d],
      [a, c, b, d],
      [a, d, b, c],
    ];
    const cost = ([p, q, r, s]: [number, number, number, number]): number => n(key(p, q)) + n(key(r, s));
    const best = splits.reduce((m, x) => (cost(x) < cost(m) ? x : m));
    for (const [x, y] of [[best[0], best[1]], [best[2], best[3]]]) met.set(key(x, y), n(key(x, y)) + 1);
    for (const p of four) played.set(p, played.get(p)! + 1);
    out.push(blank(out.length, Math.floor((out.length * 4) / ids.length), [best[0], best[1]], [best[2], best[3]], code()));
  }
  return out;
}

export interface TRow {
  player: number;
  played: number;
  wins: number;
  ties: number;
  losses: number;
  /** ranking points per match (win 2, tie 1) */
  avg: number;
  /** the player's alliance's points per match */
  points: number;
}

/** the table, best first. Knockout matches (and the `ftc` final) are not in it */
export function standings(t: Tournament): TRow[] {
  const rows = new Map(t.players.map((p) => [p.id, { player: p.id, played: 0, wins: 0, ties: 0, losses: 0, avg: 0, points: 0 }]));
  for (const m of t.matches) {
    if (!m.score || m.knockout) continue;
    for (const side of ['red', 'blue'] as const) {
      const own = m.score[side];
      const other = m.score[side === 'red' ? 'blue' : 'red'];
      for (const id of m[side]) {
        const r = rows.get(id);
        if (!r) continue;
        r.played++;
        r.points += own;
        if (own > other) r.wins++;
        else if (own === other) r.ties++;
        else r.losses++;
      }
    }
  }
  const out = [...rows.values()];
  for (const r of out) {
    if (r.played === 0) continue;
    r.avg = (r.wins * 2 + r.ties) / r.played;
    r.points /= r.played;
  }
  const seat = new Map(t.players.map((p, i) => [p.id, i]));
  return out.sort((a, b) => b.avg - a.avg || b.points - a.points || b.wins - a.wins || seat.get(a.player)! - seat.get(b.player)!);
}

export const ready = (m: TMatch): boolean => m.red.length > 0 && m.blue.length > 0;
export const playable = (m: TMatch): boolean => m.score === null && ready(m);

const winnerSide = (m: TMatch): TSide | null => (!m.score || m.score.red === m.score.blue ? null : m.score.red > m.score.blue ? 'red' : 'blue');

/** what follows from the results that are in: the next slot, the final, the champion */
function settle(t: Tournament, env: TEnv): void {
  t.champions = [];
  t.phase = 'jogando';
  if (t.format === 'mata') {
    for (const m of t.matches) {
      const w = winnerSide(m);
      if (m.to) t.matches[m.to.match][m.to.side] = w ? [...m[w]] : [];
      else if (w) t.champions = [...m[w]];
    }
  } else if (t.matches.filter((m) => !m.knockout).every((m) => m.score !== null)) {
    const table = standings(t);
    if (t.format === 'liga') t.champions = [table[0].player];
    else {
      let final = t.matches.find((m) => m.knockout);
      if (!final) {
        const [a, b, c, d] = table.map((r) => r.player);
        final = blank(t.matches.length, Math.max(...t.matches.map((m) => m.round)) + 1, [a, d], [b, c], env.code(), true);
        t.matches.push(final);
      }
      const w = winnerSide(final);
      if (w) t.champions = [...final[w]];
    }
  }
  if (t.champions.length > 0) t.phase = 'fim';
}

/** does anything already played depend on this match? Then its result cannot be taken back alone */
function undoable(t: Tournament, m: TMatch): string | null {
  if (m.to && t.matches[m.to.match].score) return 'A partida seguinte já foi jogada. Desfaça aquela primeiro.';
  if (!m.knockout && t.matches.some((q) => q.knockout && q.score)) return 'A final já foi jogada. Desfaça a final primeiro.';
  return null;
}

/** ONE CHANGE. Returns the new tournament, or the sentence that says why not. */
export function act(t0: Tournament, a: TAction, env: TEnv): Tournament | string {
  const t = clone(t0);
  t.rev++;
  switch (a.k) {
    case 'enter': {
      const name = cleanName(a.name);
      if (t.phase !== 'inscricao') return 'As inscrições já fecharam.';
      if (!name) return 'Escreva um nome.';
      if (t.players.length >= T_MAX_PLAYERS) return `O torneio já tem ${T_MAX_PLAYERS} jogadores.`;
      if (t.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return `Já existe “${name}” no torneio. Use outro nome.`;
      t.players.push({ id: t.nextId++, name });
      return t;
    }
    case 'leave':
      if (t.phase !== 'inscricao') return 'O torneio já começou.';
      t.players = t.players.filter((p) => p.id !== a.player);
      return t;
    case 'start': {
      if (t.phase !== 'inscricao') return 'O torneio já começou.';
      if (t.players.length < T_MIN[t.format]) return `Este formato precisa de pelo menos ${T_MIN[t.format]} jogadores.`;
      const ids = shuffled(t.players.map((p) => p.id), env.random);
      t.matches = t.format === 'liga' ? league(ids, env.code) : t.format === 'mata' ? knockout(ids, env.code) : pairs(ids, t.rounds, env.code, env.random);
      t.phase = 'jogando';
      return t;
    }
    case 'score': {
      const m = t.matches[a.match];
      if (!m) return 'Essa partida não existe.';
      if (!ready(m)) return 'Ainda faltam os jogadores desta partida.';
      const fine = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= T_SCORE_MAX;
      if (!fine(a.red) || !fine(a.blue)) return `O placar vai de 0 a ${T_SCORE_MAX}.`;
      if (m.score) {
        const no = undoable(t, m);
        if (no) return no;
        if (!m.knockout && t.matches.some((q) => q.knockout && q.score === null && t.format === 'ftc')) t.matches = t.matches.filter((q) => !q.knockout);
      }
      if (m.knockout && a.red === a.blue) {
        // a tie decides nothing here: play it again in the same room
        m.score = null;
        m.by = null;
        m.ties++;
      } else {
        m.score = { red: a.red, blue: a.blue };
        m.by = a.by ?? 'mesa';
      }
      settle(t, env);
      return t;
    }
    case 'undo': {
      const m = t.matches[a.match];
      if (!m?.score) return 'Essa partida ainda não tem placar.';
      const no = undoable(t, m);
      if (no) return no;
      m.score = null;
      m.by = null;
      if (!m.knockout && t.format === 'ftc') t.matches = t.matches.filter((q) => !q.knockout);
      settle(t, env);
      return t;
    }
  }
}

/** “Rodada 2”, “Semifinal 1”, “Final” */
export function matchTitle(t: Tournament, m: TMatch): string {
  const last = Math.max(...t.matches.map((q) => q.round));
  const mates = t.matches.filter((q) => q.round === m.round);
  if (m.knockout) {
    if (m.round === last) return 'Final';
    const name = last - m.round === 1 ? 'Semifinal' : last - m.round === 2 ? 'Quartas' : 'Oitavas';
    return mates.length > 1 ? `${name} ${mates.indexOf(m) + 1}` : name;
  }
  return `Partida ${m.id + 1}`;
}

/** the next match a player has to be in */
export const nextFor = (t: Tournament, player: number): TMatch | null => t.matches.find((m) => playable(m) && (m.red.includes(player) || m.blue.includes(player))) ?? null;

export const sideOf = (m: TMatch, player: number): TSide | null => (m.red.includes(player) ? 'red' : m.blue.includes(player) ? 'blue' : null);

/** force stored data onto a tournament, or null when it is not one this version can run */
export function coerceTournament(raw: unknown): Tournament | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Tournament;
  const list = (x: unknown): x is unknown[] => Array.isArray(x);
  if (typeof r.game !== 'string' || typeof r.name !== 'string') return null;
  if (r.v !== 1 || !['liga', 'mata', 'ftc'].includes(r.format) || !['inscricao', 'jogando', 'fim'].includes(r.phase)) return null;
  if (!list(r.players) || !list(r.matches) || !list(r.champions) || r.players.length > T_MAX_PLAYERS || r.matches.length > 400) return null;
  if (!r.players.every((p) => p && Number.isInteger(p.id) && cleanName(p.name) === p.name && p.name !== '')) return null;
  const ids = new Set(r.players.map((p) => p.id));
  const team = (x: unknown): boolean => list(x) && x.length <= 2 && x.every((i) => ids.has(i as number));
  const good = r.matches.every(
    (m, i) =>
      m &&
      m.id === i &&
      Number.isInteger(m.round) &&
      team(m.red) &&
      team(m.blue) &&
      typeof m.room === 'string' &&
      typeof m.knockout === 'boolean' &&
      (m.score === null || (Number.isFinite(m.score?.red) && Number.isFinite(m.score?.blue))) &&
      (m.to === null || (Number.isInteger(m.to?.match) && m.to.match > i && m.to.match < r.matches.length && ['red', 'blue'].includes(m.to.side))),
  );
  if (!good || !team(r.champions) || !Number.isInteger(r.nextId) || !Number.isInteger(r.rev) || !Number.isInteger(r.rounds)) return null;
  return clone(r);
}
