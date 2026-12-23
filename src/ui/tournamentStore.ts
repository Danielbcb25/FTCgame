import { useCallback, useRef, useState } from 'react';
import { TOURNAMENT_KEY } from '../storageKeys';
import { generateRoomCode } from '../net/roomCode';
import type { TournamentRequest, TournamentView } from '../tournament/api';
import { act, cleanName, coerceTournament, newTournament, type Tournament } from '../tournament/model';
import { useDesk, type Source } from './deskClient';

/**
 * THE TOURNAMENT ON SCREEN, from whichever of three places holds it.
 *
 *  • connected to a LAN server, or in a P2P group: theirs (`deskClient.ts`);
 *  • anywhere else: one kept on this device, where the organiser types the scores.
 *
 * All answer to the same requests, so the screen does not ask which it is talking to except to
 * decide whether there are rooms to play in.
 */

interface Saved {
  /** the one kept on this device */
  t: Tournament | null;
  /** the name typed last, so a player enters once per device and not once per match */
  name: string;
}

function load(): Saved {
  try {
    const r = JSON.parse(localStorage.getItem(TOURNAMENT_KEY) ?? 'null') as Record<string, unknown> | null;
    return { t: coerceTournament(r?.t), name: cleanName(r?.name) };
  } catch {
    return { t: null, name: '' };
  }
}

export interface TournamentHook {
  /** null until the server first answers */
  view: TournamentView | null;
  src: Source;
  /** whoever holds the shared tournament has stopped answering */
  offline: boolean;
  error: string | null;
  busy: boolean;
  name: string;
  setName: (n: string) => void;
  send: (r: TournamentRequest) => Promise<boolean>;
}

const isView = (v: object): v is TournamentView => (v as TournamentView).lan === true;

export function useTournament(): TournamentHook {
  const desk = useDesk<TournamentView, TournamentRequest>('torneio', isView);
  const saved = useRef<Saved | null>(null);
  saved.current ??= load();
  const [name, setNameState] = useState(saved.current.name);
  const [local, setLocal] = useState(saved.current.t);
  const [error, setError] = useState<string | null>(null);

  const keep = useCallback((p: Partial<Saved>): boolean => {
    saved.current = { ...saved.current!, ...p };
    try {
      localStorage.setItem(TOURNAMENT_KEY, JSON.stringify(saved.current));
      return true;
    } catch {
      return false;
    }
  }, []);

  const send = async (r: TournamentRequest): Promise<boolean> => {
    if (desk.src) return desk.send(r);
    const got = localAct(saved.current!.t, r);
    setError(typeof got === 'string' ? got : null);
    if (typeof got === 'string') return false;
    setLocal(got);
    if (!keep({ t: got })) setError('Não foi possível salvar neste navegador. O torneio some se você fechar a página.');
    return true;
  };

  const setName = (n: string): void => {
    setNameState(n);
    keep({ name: cleanName(n) });
  };
  return {
    view: desk.src ? desk.view : { lan: true, t: local, organiser: true, me: null, rooms: [], urls: [] },
    src: desk.src,
    offline: desk.offline,
    error: desk.src ? desk.error : error,
    busy: desk.busy,
    name,
    setName,
    send,
  };
}

function localAct(t: Tournament | null, r: TournamentRequest): Tournament | null | string {
  if (r.k === 'create') return newTournament(r.name, r.format, r.rounds, r.game);
  if (r.k === 'close') return null;
  if (!t || r.k === 'report') return 'Não há torneio aberto.';
  return act(t, r, { random: Math.random, code: generateRoomCode });
}
