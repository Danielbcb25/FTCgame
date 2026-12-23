import { useCallback, useEffect, useRef, useState } from 'react';
import { TOURNAMENT_KEY } from '../storageKeys';
import { lanActive, lanServerHttpUrl } from '../net/env';
import { generateRoomCode } from '../net/roomCode';
import type { TournamentReply, TournamentRequest, TournamentView } from '../tournament/api';
import { act, cleanName, coerceTournament, newTournament, type Tournament } from '../tournament/model';

/**
 * THE TOURNAMENT ON SCREEN, from whichever of two places holds it.
 *
 *  • connected to a LAN server: the server's, polled, with this device's key and player token;
 *  • anywhere else: one kept on this device, where the organiser types the scores.
 *
 * Both answer to the same requests, so the screen does not ask which it is talking to except to
 * decide whether there are rooms to play in.
 */

interface Saved {
  /** the one kept on this device */
  t: Tournament | null;
  /** given by a LAN server: proof of being the organiser, and of being a player */
  key: string;
  token: string;
  /** the name typed last, so a player enters once per device and not once per match */
  name: string;
}

function load(): Saved {
  const none: Saved = { t: null, key: '', token: '', name: '' };
  try {
    const r = JSON.parse(localStorage.getItem(TOURNAMENT_KEY) ?? 'null') as Record<string, unknown> | null;
    if (!r) return none;
    const s = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 64) : '');
    return { t: coerceTournament(r.t), key: s(r.key), token: s(r.token), name: cleanName(r.name) };
  } catch {
    return none;
  }
}

const POLL_MS = 2000;

export interface TournamentHook {
  /** null until the server first answers */
  view: TournamentView | null;
  lan: boolean;
  /** the LAN server has stopped answering */
  offline: boolean;
  error: string | null;
  busy: boolean;
  name: string;
  setName: (n: string) => void;
  send: (r: TournamentRequest) => Promise<boolean>;
}

export function useTournament(): TournamentHook {
  const lan = lanActive();
  const saved = useRef<Saved | null>(null);
  saved.current ??= load();
  const [name, setNameState] = useState(saved.current.name);
  const [view, setView] = useState<TournamentView | null>(() => (lan ? null : localView(saved.current!.t)));
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const keep = useCallback((p: Partial<Saved>): boolean => {
    saved.current = { ...saved.current!, ...p };
    try {
      localStorage.setItem(TOURNAMENT_KEY, JSON.stringify(saved.current));
      return true;
    } catch {
      return false;
    }
  }, []);
  const headers = (): Record<string, string> => ({
    ...(saved.current!.key ? { 'x-torneio-chave': saved.current!.key } : {}),
    ...(saved.current!.token ? { 'x-torneio-jogador': saved.current!.token } : {}),
  });

  useEffect(() => {
    if (!lan) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async (): Promise<void> => {
      try {
        const r = await fetch(`${lanServerHttpUrl()}/api/tournament`, { headers: headers(), cache: 'no-store' });
        const v = (await r.json()) as TournamentView;
        if (!alive) return;
        if (v?.lan !== true) throw new Error('not a tournament server');
        setView(v);
        setOffline(false);
      } catch {
        if (alive) setOffline(true);
      }
      if (alive) timer = setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [lan]);

  const send = async (r: TournamentRequest): Promise<boolean> => {
    setError(null);
    if (!lan) {
      const got = localAct(saved.current!.t, r);
      if (typeof got === 'string') {
        setError(got);
        return false;
      }
      setView(localView(got));
      if (!keep({ t: got })) setError('Não foi possível salvar neste navegador. O torneio some se você fechar a página.');
      return true;
    }
    setBusy(true);
    try {
      const res = await fetch(`${lanServerHttpUrl()}/api/tournament`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers() },
        body: JSON.stringify(r),
      });
      const j = (await res.json()) as TournamentReply;
      if (j.error || !j.view) {
        setError(j.error ?? 'O servidor não entendeu o pedido. Reinicie-o e tente de novo.');
        return false;
      }
      if (j.key) keep({ key: j.key });
      if (j.token) keep({ token: j.token });
      setView(j.view);
      setOffline(false);
      return true;
    } catch {
      setError('O servidor da LAN não respondeu. Confira se ele ainda está aberto.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const setName = (n: string): void => {
    setNameState(n);
    keep({ name: cleanName(n) });
  };
  return { view, lan, offline, error, busy, name, setName, send };
}

const localView = (t: Tournament | null): TournamentView => ({ lan: true, t, organiser: true, me: null, rooms: [], urls: [] });

function localAct(t: Tournament | null, r: TournamentRequest): Tournament | null | string {
  if (r.k === 'create') return newTournament(r.name, r.format, r.rounds, r.game);
  if (r.k === 'close') return null;
  if (!t) return 'Não há torneio aberto.';
  return act(t, r, { random: Math.random, code: generateRoomCode });
}
