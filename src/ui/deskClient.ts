import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { askGroup, groupState, resumeGroup, subscribeGroup, type GroupState, type Who } from '../lan/group';
import type { DeskName, Granted } from '../net/desk';
import { lanActive, lanServerHttpUrl } from '../net/env';
import { DESK_KEY } from '../storageKeys';

/**
 * ASKING A DESK (`net/desk.ts`) FROM A SCREEN, wherever it is: a LAN server over HTTP, or the P2P
 * group over its data channel. Both answer the same questions with the same words.
 */

const PATH: Record<DeskName, string> = { torneio: '/api/tournament', carreira: '/api/league' };
const POLL_MS = 2000;
const TIMEOUT_MS = 6000;
const RINGS_KEPT = 12;
const RESULTS_KEPT = 20;
/** a result nobody could take in this long is for a match long over */
const RESULT_KEEP_MS = 24 * 3600 * 1000;

/** which place answers: `lan`, `grupo CODE`, or null for neither */
export type Source = string | null;
const sourceOf = (g: GroupState): Source => (lanActive() ? 'lan' : g.role === 'none' ? null : `grupo ${g.code}`);

interface Waiting {
  src: string;
  desk: DeskName;
  body: object;
  at: number;
}
interface Saved {
  /** `source/desk` → what this browser proves itself with there */
  rings: Record<string, Who>;
  /** results played but not handed in yet */
  results: Waiting[];
  /** the program this player's team runs in a shared career */
  autoId: string | null;
}
function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(DESK_KEY) ?? 'null') as Partial<Saved> | null;
    return { rings: s?.rings && typeof s.rings === 'object' ? s.rings : {}, results: Array.isArray(s?.results) ? s.results : [], autoId: typeof s?.autoId === 'string' ? s.autoId : null };
  } catch {
    return { rings: {}, results: [], autoId: null };
  }
}
/** what could not be stored still works until the tab closes */
let memory: Saved | null = null;
function save(s: Saved): void {
  try {
    localStorage.setItem(DESK_KEY, JSON.stringify(s));
    memory = null;
  } catch {
    memory = s;
  }
}
const saved = (): Saved => memory ?? load();

export const careerAuto = (): string | null => saved().autoId;
export const setCareerAuto = (autoId: string | null): void => save({ ...saved(), autoId });

const ringOf = (src: string, desk: DeskName): Who => {
  const r = saved().rings[`${src}/${desk}`];
  return { key: typeof r?.key === 'string' ? r.key : '', token: typeof r?.token === 'string' ? r.token : '' };
};
function keepRing(src: string, desk: DeskName, got: Granted): void {
  if (!got.key && !got.token) return;
  const s = saved();
  const id = `${src}/${desk}`;
  const old = ringOf(src, desk);
  const rest = Object.entries(s.rings).filter(([k]) => k !== id);
  save({ ...s, rings: Object.fromEntries([...rest, [id, { key: got.key ?? old.key, token: got.token ?? old.token }] as [string, Who]].slice(-RINGS_KEPT)) });
}

type Reply = Granted & { error?: string; view?: object };

async function ask(src: string, desk: DeskName, body: object | null): Promise<Reply> {
  const who = ringOf(src, desk);
  let r: Reply;
  if (src === 'lan') {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${lanServerHttpUrl()}${PATH[desk]}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(who.key ? { 'x-torneio-chave': who.key } : {}),
          ...(who.token ? { 'x-torneio-jogador': who.token } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: stop.signal,
      });
      r = (await res.json()) as Reply;
    } finally {
      clearTimeout(timer);
    }
  } else {
    if (src !== sourceOf(groupState())) throw new Error('outro grupo');
    r = (await askGroup(desk, body, who)) as Reply;
  }
  if (body) keepRing(src, desk, r);
  return r;
}

// ── results ─────────────────────────────────────────────────────────────────

let flushing = false;
async function flush(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    for (const w of saved().results) {
      const late = !(Date.now() - w.at < RESULT_KEEP_MS);
      if (!late && w.src !== sourceOf(groupState())) continue;
      // an answer of any kind settles it: a refusal would be the same tomorrow
      const settled = late || (await ask(w.src, w.desk, w.body).then((r) => typeof r === 'object', () => false));
      if (!settled) break;
      const s = saved();
      save({ ...s, results: s.results.filter((x) => x.at !== w.at || JSON.stringify(x.body) !== JSON.stringify(w.body)) });
    }
  } finally {
    flushing = false;
  }
}
/** hand a result in, now or as soon as the desk answers again */
export function handIn(src: string, desk: DeskName, body: object): void {
  const s = saved();
  save({ ...s, results: [...s.results, { src, desk, body, at: Date.now() }].slice(-RESULTS_KEPT) });
  void flush();
}

// ── the hook ────────────────────────────────────────────────────────────────

export function useGroup(): GroupState {
  return useSyncExternalStore(subscribeGroup, groupState, groupState);
}

export interface DeskHook<V, R> {
  src: Source;
  /** null until it first answers */
  view: V | null;
  offline: boolean;
  error: string | null;
  busy: boolean;
  send: (r: R) => Promise<boolean>;
}

export function useDesk<V extends object, R extends object>(desk: DeskName, isView: (v: object) => v is V): DeskHook<V, R> {
  const src = sourceOf(useGroup());
  const [got, setGot] = useState<{ src: Source; view: V } | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** counts requests that changed something, so a poll sent before one cannot undo what it showed */
  const sent = useRef(0);

  useEffect(() => resumeGroup(), []);
  useEffect(() => {
    setOffline(false);
    setError(null);
    if (!src) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async (): Promise<void> => {
      const before = sent.current;
      try {
        await flush();
        const v = await ask(src, desk, null);
        if (!alive) return;
        if (!isView(v)) throw new Error('not a desk');
        if (before === sent.current) setGot({ src, view: v });
        setOffline(false);
      } catch {
        if (alive) setOffline(true);
      }
      if (alive) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [src, desk, isView]);

  const send = useCallback(
    async (r: R): Promise<boolean> => {
      if (!src) return false;
      setError(null);
      setBusy(true);
      sent.current++;
      try {
        const j = await ask(src, desk, r);
        if (j.error || !j.view || !isView(j.view)) {
          setError(j.error ?? 'O servidor não entendeu o pedido. Reinicie-o e tente de novo.');
          return false;
        }
        setGot({ src, view: j.view });
        setOffline(false);
        return true;
      } catch {
        setError(src === 'lan' ? 'O servidor da LAN não respondeu. Confira se ele ainda está aberto.' : 'O grupo não respondeu. Quem o abriu precisa estar com a página aberta.');
        return false;
      } finally {
        sent.current++;
        setBusy(false);
      }
    },
    [src, desk, isView],
  );
  return { src, view: got && got.src === src ? got.view : null, offline, error, busy, send };
}
