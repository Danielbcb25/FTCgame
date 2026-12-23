/**
 * A GROUP OF FRIENDS ACROSS THE INTERNET, WITH NO SERVER: one tab answers for everybody.
 *
 * Whoever opens the group keeps its tournament and its shared career (`net/desk.ts`) in their own
 * browser. The others hold one data channel to that tab and ask it the same questions they would ask
 * a LAN server. The matches are NOT played through it: each has its own room, in the tab of whoever
 * gets there first (`matchRoom`), so the organiser's computer never runs more than its own match.
 *
 * Module state, not a component's: the group has to outlive the screen, because its members leave it
 * to play and their results come back through it.
 */
import { GROUP_DATA_KEY, GROUP_KEY } from '../storageKeys';
import type { GameId } from '../games/types';
import { answerDesk, answerFrame, type DeskLike, type DeskName, type DeskStore } from '../net/desk';
import { acceptLanGuest, connectToLanHost, type LanLink } from '../net/lanPeer';
import { CodeTaken, P2pSignals } from '../net/p2pSignal';
import { generateRoomCode, normalizeRoomCode, ROOM_CODE_LENGTH } from '../net/roomCode';
import { LeagueDesk } from '../league/desk';
import { TournamentDesk } from '../tournament/desk';
import { hostedRoomFor, keepHostedRoom, stopHostedRoom } from './hostKeeper';
import { CANNOT_REACH, hostP2p, joinP2p } from './p2p';
import type { PendingLanRoom } from './pending';

export interface Who {
  key: string;
  token: string;
}

export interface GroupState {
  role: 'none' | 'host' | 'guest';
  /** `caiu`: it was open and is being reached again */
  status: 'fechado' | 'ligando' | 'aberto' | 'caiu';
  code: string;
  /** (host) how many are connected */
  guests: number;
  error: string;
}

const NONE: GroupState = { role: 'none', status: 'fechado', code: '', guests: 0, error: '' };
const GUESTS_MAX = 24;
const ASK_TIMEOUT_MS = 8000;
const RETRY_MS = 4000;
/** the public service frees a code some seconds after the tab that held it is gone */
const TAKEN_TRIES = 8;

/** a group's address is not a room's: typing one where the other is asked must not connect */
const address = (code: string): string => `grupo-${code}`;

let state: GroupState = NONE;
const subs = new Set<() => void>();
const set = (p: Partial<GroupState>): void => {
  state = { ...state, ...p };
  for (const s of [...subs]) s();
};
export const groupState = (): GroupState => state;
export const subscribeGroup = (cb: () => void): (() => void) => {
  subs.add(cb);
  return () => subs.delete(cb);
};

// ── what this browser remembers ─────────────────────────────────────────────

interface Saved {
  code: string;
  host: boolean;
  /** left on purpose: do not come back by itself, but keep the code to reopen */
  closed: boolean;
}
export function savedGroup(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(GROUP_KEY) ?? 'null') as Saved | null;
    return s && typeof s.code === 'string' && normalizeRoomCode(s.code) === s.code && s.code.length === ROOM_CODE_LENGTH ? { code: s.code, host: s.host === true, closed: s.closed === true } : null;
  } catch {
    return null;
  }
}
function remember(s: Saved): void {
  try {
    localStorage.setItem(GROUP_KEY, JSON.stringify(s));
  } catch {
    /* the group still works until this tab closes */
  }
}

const readDesks = (): Record<string, object | null> => {
  try {
    return (JSON.parse(localStorage.getItem(GROUP_DATA_KEY) ?? '{}') ?? {}) as Record<string, object | null>;
  } catch {
    return {};
  }
};
const deskStore = (name: DeskName): DeskStore => ({
  load: () => readDesks()[name] ?? null,
  save: (data) => {
    try {
      localStorage.setItem(GROUP_DATA_KEY, JSON.stringify({ ...readDesks(), [name]: data }));
    } catch {
      set({ error: 'Não foi possível salvar neste navegador. O que for jogado some se você fechar a página.' });
    }
  },
});

// ── the desks ───────────────────────────────

let desks: Record<DeskName, DeskLike> | null = null;
const theDesks = (): Record<DeskName, DeskLike> => (desks ??= { torneio: new TournamentDesk({ store: deskStore('torneio'), trust: true }), carreira: new LeagueDesk(deskStore('carreira')) });

// ── being the host ──────────────────────────────────────────────────────────

let signals: P2pSignals | null = null;
const links = new Map<string, LanLink>();
/** every open, join or leave starts a new one, so an old attempt that lands late is dropped */
let epoch = 0;

function shut(): void {
  epoch++;
  signals?.stopHosting();
  signals?.close();
  signals = null;
  for (const l of links.values()) l.pc.close();
  links.clear();
  guest?.pc.close();
  guest = null;
  for (const w of waiting.values()) w.no(new Error('fechado'));
  waiting.clear();
}

async function admit(bus: P2pSignals, peer: string, mine: number): Promise<void> {
  if (links.size >= GUESTS_MAX) return;
  const link = await acceptLanGuest(bus, peer, { timeoutMs: 20_000 }).catch(() => null);
  if (!link) return;
  if (mine !== epoch) return link.pc.close();
  links.set(peer, link);
  const on = (raw: unknown): void => {
    const back = answerFrame(theDesks(), raw);
    if (back && link.control.readyState === 'open') link.control.send(back);
  };
  const early = link.takeEarly();
  link.control.addEventListener('message', (e: MessageEvent) => on(e.data));
  early.forEach(on);
  const gone = (): void => {
    if (!links.delete(peer)) return;
    link.pc.close();
    if (mine === epoch) set({ guests: links.size });
  };
  link.control.addEventListener('close', gone);
  link.pc.addEventListener('connectionstatechange', () => link.pc.connectionState === 'failed' && gone());
  set({ guests: links.size });
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** open a group in this tab. The code is the last one this browser used, so links keep working */
export async function openGroup(): Promise<void> {
  shut();
  const mine = epoch;
  const old = savedGroup();
  const code = old?.host ? old.code : generateRoomCode();
  state = { ...NONE, role: 'host', status: 'ligando', code };
  set({});
  for (let i = 0; ; i++) {
    const bus = new P2pSignals();
    try {
      bus.onPeer((peer) => void admit(bus, peer, mine));
      await bus.host(address(code));
      if (mine !== epoch) return bus.close();
      signals = bus;
      remember({ code, host: true, closed: false });
      return set({ status: 'aberto', error: '' });
    } catch (e) {
      bus.close();
      if (mine !== epoch) return;
      if (e instanceof CodeTaken && i < TAKEN_TRIES) await wait(RETRY_MS);
      else {
        state = NONE;
        return set({ error: e instanceof CodeTaken ? 'Este grupo já está aberto em outra aba. Feche aquela primeiro.' : (e as Error).message });
      }
      if (mine !== epoch) return;
    }
  }
}

// ── being a member ──────────────────────────────────────────────────────────

let guest: LanLink | null = null;
let asked = 0;
let missed = 0;
const waiting = new Map<number, { yes: (r: object) => void; no: (e: Error) => void }>();

async function reach(code: string, mine: number): Promise<void> {
  const bus = new P2pSignals();
  try {
    const hostId = await bus.join(address(code));
    let gone = false;
    bus.onPeerGone((p) => (gone ||= p === hostId));
    const link = await connectToLanHost(bus, hostId, { timeoutMs: 20_000 }).catch(() => {
      throw new Error(gone ? 'Este grupo não está aberto agora. Confira o código e peça para quem o criou abrir o grupo.' : CANNOT_REACH);
    });
    if (mine !== epoch) return link.pc.close();
    const hear = (raw: unknown): void => {
      try {
        const m = JSON.parse(String(raw)) as { i: number; r: object };
        waiting.get(m.i)?.yes(m.r);
        waiting.delete(m.i);
        missed = 0;
      } catch {
        /* not an answer */
      }
    };
    const early = link.takeEarly();
    link.control.addEventListener('message', (e: MessageEvent) => hear(e.data));
    early.forEach(hear);
    link.control.addEventListener('close', () => guest === link && lost());
    link.pc.addEventListener('connectionstatechange', () => guest === link && link.pc.connectionState === 'failed' && lost());
    guest = link;
    missed = 0;
  } finally {
    bus.close();
  }
}

/** the line dropped, or the host's tab closed: keep trying until told to stop */
function lost(): void {
  guest?.pc.close();
  guest = null;
  for (const w of waiting.values()) w.no(new Error('caiu'));
  waiting.clear();
  const mine = epoch;
  const { code } = state;
  set({ status: 'caiu' });
  void (async () => {
    while (mine === epoch) {
      await wait(RETRY_MS);
      if (mine !== epoch) return;
      try {
        await reach(code, mine);
        if (mine === epoch) set({ status: 'aberto', error: '' });
        return;
      } catch {
        /* the host may be back in a minute */
      }
    }
  })();
}

export async function joinGroup(raw: string): Promise<void> {
  const code = normalizeRoomCode(raw);
  shut();
  const mine = epoch;
  state = { ...NONE, role: 'guest', status: 'ligando', code };
  set({});
  try {
    await reach(code, mine);
    if (mine !== epoch) return;
    remember({ code, host: false, closed: false });
    set({ status: 'aberto' });
  } catch (e) {
    if (mine !== epoch) return;
    state = NONE;
    set({ error: (e as Error).message });
  }
}

/** close it for now. What it holds stays saved, and the same code opens it again */
export function leaveGroup(): void {
  const s = savedGroup();
  if (s) remember({ ...s, closed: true });
  shut();
  state = NONE;
  set({});
}

/** after a reload: back into the group this tab was in */
export function resumeGroup(): void {
  const s = savedGroup();
  if (state.role !== 'none' || !s || s.closed) return;
  if (s.host) void openGroup();
  else {
    epoch++;
    state = { ...NONE, role: 'guest', status: 'caiu', code: s.code };
    lost();
  }
}

export async function askGroup(desk: DeskName, body: object | null, who: Who): Promise<object> {
  if (state.role === 'host') return answerDesk(theDesks(), desk, body, { ...who, local: true });
  const link = guest;
  if (!link || link.control.readyState !== 'open') throw new Error('sem grupo');
  const i = ++asked;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(i);
      reject(new Error('sem resposta'));
      // the far tab can vanish without a word; two silences in a row is gone
      if (++missed >= 2 && guest === link) lost();
    }, ASK_TIMEOUT_MS);
    const end = <T,>(f: (x: T) => void) => (x: T): void => {
      clearTimeout(timer);
      f(x);
    };
    waiting.set(i, { yes: end(resolve), no: end(reject) });
    link.control.send(JSON.stringify({ i, d: desk, q: body, ...who }));
  });
}

/**
 * THE ROOM OF ONE MATCH: whoever arrives first opens it in their tab, the others connect to them.
 * The public service hands a code to one tab only, so two who arrive together cannot both open it.
 */
export async function matchRoom(code: string, game: GameId): Promise<PendingLanRoom> {
  const kept = hostedRoomFor(code);
  if (kept && !kept.started) return { transport: kept.transport, code, hosting: true };
  // its match began and we left it: that room seats nobody again, so a replay needs a new one
  if (kept) stopHostedRoom();
  for (let i = 0; ; i++) {
    try {
      const host = await hostP2p(game, {}, true, code);
      keepHostedRoom(host);
      return { transport: host.transport, code, hosting: true };
    } catch (e) {
      if (!(e instanceof CodeTaken)) throw e;
    }
    try {
      return { transport: await joinP2p(code), code, hosting: false };
    } catch (e) {
      // the tab that had it is gone and the service has not freed the code yet
      if (i >= 2) throw e;
    }
  }
}
