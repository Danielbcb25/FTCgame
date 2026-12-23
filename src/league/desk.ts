import { Desk, MEMORY, type Caller, type DeskStore, type Granted } from '../net/desk';
import { generateRoomCode } from '../net/roomCode';
import { difficultyOf, type Difficulty } from '../career/model';
import { coerceLeague, leagueAct, newLeague, pendingMatches, type LAction, type LEnv, type League } from './model';

/** THE SHARED CAREER'S DESK: who may do what to `model.ts`. Results come from the players' browsers. */

/** a player's own actions arrive without `team`: the desk knows whose they are */
type Mine<A> = A extends { team: number } ? Omit<A, 'team'> : A;
export type LeagueRequest = Mine<Exclude<LAction, { k: 'leave' }>> | { k: 'leave'; team: number } | { k: 'create'; name: string; difficulty?: Difficulty } | { k: 'close' };

export interface LeagueView {
  career: true;
  l: League | null;
  organiser: boolean;
  /** this device's team id, or null */
  me: number | null;
}

export interface LeagueReply extends Granted {
  error?: string;
  view?: LeagueView;
}

export class LeagueDesk extends Desk<League> {
  constructor(
    store: DeskStore = MEMORY,
    private readonly env: LEnv & { seed: () => number } = { code: generateRoomCode, seed: () => (Math.random() * 0x7fffffff) | 0 },
  ) {
    super(store, coerceLeague);
  }

  view(c: Caller): LeagueView {
    return { career: true, l: this.state, organiser: this.state !== null && this.organises(c), me: this.seatOf(c) };
  }

  /** one request. A string is the reason it was refused */
  handle(req: LeagueRequest, c: Caller): Granted | string {
    const boss = this.organises(c);
    const me = this.seatOf(c);
    const apply = (a: LAction): string | null => {
      if (!this.state) return 'Não há carreira aberta.';
      const next = leagueAct(this.state, a, this.env);
      if (typeof next === 'string') return next;
      this.state = next;
      this.save();
      return null;
    };
    const onlyBoss = 'Só quem criou a carreira pode fazer isso.';
    switch (req?.k) {
      case 'create':
        if (this.state && !boss) return 'Já existe uma carreira aqui. Peça a quem criou para encerrá-la.';
        return this.begin(newLeague(req.name, this.env.seed(), difficultyOf(req.difficulty)));
      case 'close':
        return boss ? this.end() : onlyBoss;
      case 'enter': {
        if (me !== null) return 'Este aparelho já tem uma equipe.';
        const no = apply({ k: 'enter', name: req.name, number: req.number });
        return no ?? this.seat(this.state!.teams[this.state!.teams.length - 1].id);
      }
      case 'leave': {
        const id = Number(req.team);
        if (!boss && me !== id) return 'Você só pode tirar a sua equipe.';
        const no = apply({ k: 'leave', team: id });
        if (no) return no;
        this.unseat(id);
        return {};
      }
      case 'prep':
      case 'fit':
      case 'ready':
      case 'pick':
      case 'answer':
        if (me === null) return 'Entre na carreira primeiro.';
        return apply({ ...req, team: me } as LAction) ?? {};
      case 'report': {
        const l = this.state;
        const seat = l ? l.teams.findIndex((t) => t.id === me) : -1;
        const m = l?.event ? pendingMatches(l.event).find((x) => x.id === req.match) : undefined;
        // already recorded by somebody else in the room: that is what was wanted
        if (!m) return {};
        if (!boss && !m.people.includes(seat)) return 'Você não está nessa partida.';
        return apply(req) ?? {};
      }
      case 'start':
      case 'draw':
      case 'decide':
      case 'next':
        return boss ? (apply(req) ?? {}) : onlyBoss;
      default:
        return 'Pedido desconhecido.';
    }
  }
}
