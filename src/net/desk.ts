/**
 * A DESK — the one place a shared tournament or career lives, and who may change it.
 *
 * It runs in two places from the same code: the LAN server (`server/tournament.ts`) and the tab of
 * whoever opened a P2P group (`lan/group.ts`). Everybody else sends it requests and draws the view
 * it answers with.
 *
 *  • THE ORGANISER is whoever created it (a key their browser keeps) or anyone at the machine it
 *    runs on, so losing the key is not losing the event.
 *  • A PLAYER is a token their browser keeps, so nobody can act in another's name.
 */
export interface Caller {
  key?: string;
  token?: string;
  /** at the machine the desk runs on, and not a web page from somewhere else */
  local: boolean;
}

/** what every accepted request answers with */
export interface Granted {
  key?: string;
  token?: string;
}

/** where a desk is kept. `load` returns whatever `save` was last given, or null */
export interface DeskStore {
  load(): unknown;
  save(data: object | null): void;
}

export const MEMORY: DeskStore = { load: () => null, save: () => undefined };

const secret = (): string => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

export abstract class Desk<S> {
  protected state: S | null = null;
  private key = '';
  protected seats = new Map<string, number>();

  constructor(
    private readonly store: DeskStore,
    coerce: (raw: unknown) => S | null,
  ) {
    const s = store.load() as { t?: unknown; key?: unknown; seats?: unknown } | null;
    const t = s ? coerce(s.t) : null;
    if (!s || !t || typeof s.key !== 'string') return;
    this.state = t;
    this.key = s.key;
    if (Array.isArray(s.seats)) this.seats = new Map(s.seats.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'number'));
  }

  protected save(): void {
    this.store.save(this.state ? { t: this.state, key: this.key, seats: [...this.seats] } : null);
  }

  protected organises(c: Caller): boolean {
    return c.local || (this.key !== '' && c.key === this.key);
  }

  protected seatOf(c: Caller): number | null {
    return (c.token && this.state && this.seats.get(c.token)) || null;
  }

  protected begin(state: S): Granted {
    this.state = state;
    this.key = secret();
    this.seats.clear();
    this.save();
    return { key: this.key };
  }

  protected end(): Granted {
    this.state = null;
    this.key = '';
    this.seats.clear();
    this.save();
    return {};
  }

  protected seat(id: number): Granted {
    const token = secret();
    this.seats.set(token, id);
    this.save();
    return { token };
  }

  protected unseat(id: number): void {
    for (const [tok, i] of this.seats) if (i === id) this.seats.delete(tok);
    this.save();
  }
}

// ── the desks of a P2P group, and the frames that reach them ─────────────────

export type DeskName = 'torneio' | 'carreira';

export interface DeskLike {
  view(c: Caller): object;
  handle(r: never, c: Caller): Granted | string;
}

/** one question to a desk, answered as the LAN server answers it over HTTP */
export function answerDesk(all: Record<DeskName, DeskLike>, desk: DeskName, body: object | null, who: Caller): object {
  const d = Object.prototype.hasOwnProperty.call(all, desk) ? all[desk] : null;
  if (!d) return { error: 'Pedido desconhecido.' };
  if (!body) return d.view(who);
  const got = d.handle(body as never, who);
  if (typeof got === 'string') return { error: got };
  return { ...got, view: d.view({ ...who, key: got.key ?? who.key, token: got.token ?? who.token }) };
}

const text = (x: unknown): string | undefined => (typeof x === 'string' && x !== '' ? x.slice(0, 64) : undefined);

/** (host) a member's frame → the frame to send back, or null for one that asks nothing */
export function answerFrame(all: Record<DeskName, DeskLike>, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 8192) return null;
  try {
    const m = JSON.parse(raw) as { i?: unknown; d?: unknown; q?: unknown; key?: unknown; token?: unknown };
    if (typeof m?.i !== 'number' || typeof m.d !== 'string') return null;
    const body = m.q && typeof m.q === 'object' ? m.q : null;
    return JSON.stringify({ i: m.i, r: answerDesk(all, m.d as DeskName, body, { key: text(m.key), token: text(m.token), local: false }) });
  } catch {
    return null;
  }
}
