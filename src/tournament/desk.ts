import { simModuleFor } from '../games/sim';
import { Desk, MEMORY, type Caller, type DeskStore, type Granted } from '../net/desk';
import { generateRoomCode } from '../net/roomCode';
import type { TournamentRequest, TournamentRoom, TournamentView } from './api';
import { act, cleanName, coerceTournament, newTournament, playable, sideOf, type TAction, type TEnv, type Tournament } from './model';

/**
 * THE TOURNAMENT'S DESK. The bracket is `model.ts`; this adds who is asking and what a room scored.
 *
 * A SCORE comes from the room, matched by driver name. Drivers in each other's seats are swapped
 * back; a line-up that is neither is not recorded, and the organiser types it. On the LAN the server
 * reads its own rooms. In a P2P group the players' browsers say what the score was (`trust`), which
 * is why that is for people who trust each other.
 */

const ENV: TEnv = { random: Math.random, code: generateRoomCode };

export interface Driver {
  alliance: 'red' | 'blue';
  handle?: string | null;
}

export interface TournamentDeskOptions {
  store?: DeskStore;
  env?: TEnv;
  /** where the other devices open this server */
  urls?: string[];
  /** take scores from the players themselves */
  trust?: boolean;
}

export class TournamentDesk extends Desk<Tournament> {
  private readonly env: TEnv;
  private readonly urls: string[];
  private readonly trust: boolean;
  /** match runs already heard about: each player in a room reports the same one */
  private readonly runs = new Set<string>();

  constructor(o: TournamentDeskOptions = {}) {
    super(o.store ?? MEMORY, coerceTournament);
    this.env = o.env ?? ENV;
    this.urls = o.urls ?? [];
    this.trust = o.trust ?? false;
  }

  view(c: Caller, rooms: TournamentRoom[] = []): TournamentView {
    return { lan: true, t: this.state, organiser: this.state !== null && this.organises(c), me: this.seatOf(c), rooms, urls: this.urls };
  }

  private apply(a: TAction): string | null {
    if (!this.state) return 'Não há torneio aberto.';
    const next = act(this.state, a, this.env);
    if (typeof next === 'string') return next;
    this.state = next;
    this.save();
    return null;
  }

  /** one request. A string is the reason it was refused */
  handle(req: TournamentRequest, c: Caller): Granted | string {
    const boss = this.organises(c);
    switch (req?.k) {
      case 'create':
        if (this.state && !boss) return 'Já existe um torneio aqui. Peça ao organizador para encerrá-lo.';
        if (!['liga', 'mata', 'ftc'].includes(req.format)) return 'Escolha um formato.';
        return this.begin(newTournament(req.name, req.format, Number(req.rounds), simModuleFor(req.game).id));
      case 'close':
        return boss ? this.end() : 'Só o organizador pode encerrar o torneio.';
      case 'enter': {
        if (req.guest && !boss) return 'Só o organizador pode inscrever outra pessoa.';
        if (!req.guest && c.token && this.seats.has(c.token)) return 'Este aparelho já está inscrito.';
        const no = this.apply({ k: 'enter', name: req.name });
        if (no) return no;
        return req.guest ? {} : this.seat(this.state!.players[this.state!.players.length - 1].id);
      }
      case 'leave': {
        if (!boss && this.seatOf(c) !== req.player) return 'Você só pode cancelar a sua inscrição.';
        const no = this.apply({ k: 'leave', player: Number(req.player) });
        if (no) return no;
        this.unseat(Number(req.player));
        return {};
      }
      case 'start':
      case 'score':
      case 'undo':
        if (!boss) return 'Só o organizador pode fazer isso.';
        return this.apply(req.k === 'score' ? { k: 'score', match: req.match, red: req.red, blue: req.blue, by: 'mesa' } : req) ?? {};
      case 'report': {
        if (!this.trust) return 'Aqui o placar vem direto da sala.';
        if (typeof req.room !== 'string' || !Array.isArray(req.drivers) || !Number.isFinite(req.score?.red) || !Number.isFinite(req.score?.blue)) return 'Placar inválido.';
        const run = `${req.room}/${String(req.run).slice(0, 20)}`;
        if (this.runs.has(run)) return {};
        if (this.report(req.room, req.score, req.drivers)) this.runs.add(run);
        return {};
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
    const t = this.state;
    const m = t?.matches.find((x) => x.room === room.toUpperCase() && playable(x));
    if (!t || !m) return false;
    let right = 0;
    let swapped = 0;
    for (const d of drivers) {
      const name = cleanName(d?.handle).toLowerCase();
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
    return this.apply({ k: 'score', match: m.id, red, blue, by: 'sala' }) === null;
  }
}
