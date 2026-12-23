import type { GameId } from '../games/types';
import type { TFormat, Tournament } from './model';

/** WHAT `/api/tournament` CARRIES. Types only: both ends import it, neither owns it. */

/** an open room on the LAN server */
export interface TournamentRoom {
  code: string;
  players: number;
  capacity: number;
  game: GameId;
  joinable: boolean;
  state: 'lobby' | 'strategy' | 'match' | 'full';
  live: { phase: string; timeLeft: number; score: { red: number; blue: number }; names: { name: string; alliance: 'red' | 'blue' }[] } | null;
}

export interface TournamentView {
  lan: true;
  t: Tournament | null;
  /** may this device run it? */
  organiser: boolean;
  /** the player this device is, or null */
  me: number | null;
  rooms: TournamentRoom[];
  /** where the other devices open this server, likeliest first */
  urls: string[];
}

export type TournamentRequest =
  | { k: 'create'; name: string; format: TFormat; rounds: number; game: GameId }
  | { k: 'close' }
  /** `guest`: the organiser signs somebody up who is not on this device */
  | { k: 'enter'; name: string; guest?: boolean }
  | { k: 'leave'; player: number }
  | { k: 'start' }
  | { k: 'score'; match: number; red: number; blue: number }
  | { k: 'undo'; match: number }
  /** a P2P group only: a player's browser says how the room it was in finished */
  | { k: 'report'; room: string; run: string; score: { red: number; blue: number }; drivers: { alliance: 'red' | 'blue'; handle: string }[] };

export interface TournamentReply {
  error?: string;
  key?: string;
  token?: string;
  view?: TournamentView;
}
