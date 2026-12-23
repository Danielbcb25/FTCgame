import type { Alliance, RobotSpec } from '../types';
import type { AllianceLine, MatchLine } from '../career/headless';
import {
  DIFFICULTIES, difficultyOf, drawMatch, earn, eligible, eventOk, eventReward, EVENTS, invite, isHuman, matchName, matchPay, membersOf, OLD_SAVE_BONUS, openEvent,
  playerPicks, PREP, PREP_PER_EVENT, reply, SEASON_PAY, settleOthers, writeLine, type CareerEvent, type Difficulty, type PlayerMatch, type PrepAction, type Trophy,
} from '../career/model';
import { careerSpec, coerceGarage, fit, fittedCost, newGarage, type Garage, type PartSlot } from '../career/garage';
import { cleanName } from '../tournament/model';

/**
 * A CAREER SHARED BY FRIENDS — the solo career's events (`career/model.ts`) with a person behind
 * each of the first teams. Plain JSON and pure functions, like the solo one.
 *
 * Everybody enters the same events, so they meet as partners and as opponents. What differs from the
 * solo season is on purpose: nobody is knocked out (three events for all, however they place), and
 * the season's champion is the person whose team collects the most advancement points.
 *
 * A match with one person in it is played on that person's own device. One with two or more is a
 * room, with AI drivers in the seats left over.
 */

export interface LeagueTeam {
  id: number;
  name: string;
  number: number;
  money: number;
  garage: Garage;
  owned: string[];
  judge: number;
  prep: number;
  ready: boolean;
  /** advancement points this season */
  points: number;
  record: { w: number; l: number; t: number };
  trophies: Trophy[];
}

export interface League {
  v: 1;
  /** changes with every action */
  rev: number;
  rng: number;
  name: string;
  /** the organiser chose it, for everybody */
  difficulty: Difficulty;
  season: number;
  /** index into `LEAGUE_EVENTS` */
  stage: number;
  phase: 'oficina' | 'evento' | 'fim';
  /** while an event is on, a team's place here is its id in the event */
  teams: LeagueTeam[];
  nextId: number;
  event: CareerEvent | null;
  /** match → the room it is played in, for matches with more than one person */
  rooms: Record<string, string>;
  /** match runs already recorded: everybody in a room reports the same one */
  runs: string[];
}

export const LEAGUE_EVENTS = [0, 2, 3] as const;
export const LEAGUE_MIN = 2;
export const LEAGUE_MAX = 8;
const RUNS_KEPT = 60;

export type LAction =
  | { k: 'enter'; name: string; number: number }
  | { k: 'leave'; team: number }
  | { k: 'prep'; team: number; what: PrepAction }
  /** fit a part, buying it the first time */
  | { k: 'fit'; team: number; slot: PartSlot; part: string }
  | { k: 'ready'; team: number; on: boolean }
  | { k: 'start' }
  | { k: 'report'; match: string; run: string; line: MatchLine }
  | { k: 'pick'; team: number; who: number }
  | { k: 'answer'; team: number; accept: boolean }
  /** the organiser moves on without somebody who is not here */
  | { k: 'draw'; match: string }
  | { k: 'decide' }
  | { k: 'next' };

export interface LEnv {
  code: () => string;
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export function newLeague(name: string, seed: number, difficulty: Difficulty = 'normal'): League {
  return { v: 1, rev: 1, rng: seed | 0, name: cleanName(name) || 'Carreira', difficulty, season: 1, stage: 0, phase: 'oficina', teams: [], nextId: 1, event: null, rooms: {}, runs: [] };
}

/** a match somebody still has to play */
export interface LeagueMatch {
  id: string;
  kind: PlayerMatch['kind'];
  index: number;
  label: string;
  red: number[];
  blue: number[];
  people: number[];
  /** ties replayed so far */
  ties: number;
}

/** the matches that wait for a person, in order. In the playoffs that is one at a time */
export function pendingMatches(e: CareerEvent): LeagueMatch[] {
  const card = (kind: PlayerMatch['kind'], index: number, label: string, red: number[], blue: number[], ties: number): LeagueMatch => ({
    id: `${kind}-${index}`,
    kind,
    index,
    label,
    red,
    blue,
    people: [...red, ...blue].filter((t) => isHuman(e, t)),
    ties,
  });
  if (e.phase === 'quals') return e.quals.map((m, i) => ({ m, i })).filter(({ m }) => !m.line).map(({ m, i }) => card('qual', i, `Classificatória ${i + 1}`, m.red, m.blue, 0)).filter((m) => m.people.length > 0);
  if (e.phase !== 'playoffs') return [];
  const i = e.bracket.findIndex((m) => m.winner === null && m.redA !== null && m.blueA !== null);
  if (i < 0) return [];
  const m = e.bracket[i];
  return [card('playoff', i, matchName(e, i), membersOf(e, m.redA!), membersOf(e, m.blueA!), m.ties)];
}

/** a pending match from one of its people's side, in the shape the solo career plays */
export function soloView(e: CareerEvent, m: LeagueMatch, who: number): PlayerMatch {
  const alliance: Alliance = m.red.includes(who) ? 'red' : 'blue';
  const partner = m[alliance].find((t) => t !== who)!;
  const opp = m[alliance === 'red' ? 'blue' : 'red'];
  return { kind: m.kind, index: m.index, label: m.label, alliance, partner: e.teams[partner], opponents: [e.teams[opp[0]], e.teams[opp[1]]], replayOf: m.ties };
}

export const leagueSpec = (t: LeagueTeam): RobotSpec => careerSpec({ team: t, garage: t.garage });

/** how good a team is when nobody plays its match: what its robot can do */
const levelOf = (t: LeagueTeam): number => Math.min(90, 30 + Math.round(fittedCost(t.garage) / 120));

/** best first */
export const seasonTable = (l: League): LeagueTeam[] => [...l.teams].sort((a, b) => b.points - a.points || b.record.w - a.record.w || a.id - b.id);

const fineLine = (x: unknown): x is AllianceLine => {
  const l = x as AllianceLine | null;
  return !!l && [l.total, l.foul, l.swarmPts, l.tips, l.auto].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 9999);
};
const cut = (l: AllianceLine): AllianceLine => ({ total: Math.round(l.total), foul: Math.round(l.foul), swarmPts: l.swarmPts, tips: l.tips, auto: l.auto });

function record(l: League, m: LeagueMatch, line: MatchLine): void {
  for (const id of m.people) {
    const side: Alliance = m.red.includes(id) ? 'red' : 'blue';
    const me = line[side].total;
    const opp = line[side === 'red' ? 'blue' : 'red'].total;
    const t = l.teams[id];
    if (me > opp) t.record.w++;
    else if (me < opp) t.record.l++;
    else t.record.t++;
    t.money += earn(matchPay(l.event!.def, me > opp), l.difficulty);
  }
  writeLine(l, m.kind, m.index, line);
  settleOthers(l);
}

/** after every change to the event: rooms for the matches ahead, and the pay once it is over */
function follow(l: League, env: LEnv, before: CareerEvent['phase'] | null): void {
  const e = l.event!;
  for (const m of pendingMatches(e)) if (m.people.length > 1) l.rooms[m.id] ??= env.code();
  if (e.phase !== 'done' || before === 'done') return;
  l.teams.forEach((t, i) => {
    const won = eventReward(e, i, l.season);
    t.money += earn(won.money, l.difficulty);
    t.trophies.push(...won.trophies);
    t.points += e.advance.find((r) => r.team === i)!.total;
  });
}

/** ONE CHANGE. Returns the new league, or the sentence that says why not. */
export function leagueAct(l0: League, a: LAction, env: LEnv): League | string {
  const l = clone(l0);
  l.rev++;
  const seat = 'team' in a ? l.teams.findIndex((t) => t.id === a.team) : -1;
  const mine = l.teams[seat];
  if ('team' in a && !mine) return 'Entre na carreira primeiro.';
  const e = l.event;
  const before = e?.phase ?? null;
  const done = (): League => {
    follow(l, env, before);
    return l;
  };
  const find = (id: string): LeagueMatch | undefined => (e ? pendingMatches(e).find((m) => m.id === id) : undefined);
  switch (a.k) {
    case 'enter': {
      const name = cleanName(a.name);
      const number = Number(a.number);
      if (l.phase !== 'oficina') return 'Espere este evento acabar para entrar.';
      if (!name) return 'Escreva o nome da equipe.';
      if (!Number.isInteger(number) || number < 1 || number > 99999) return 'O número da equipe vai de 1 a 99999.';
      if (l.teams.length >= LEAGUE_MAX) return `A carreira já tem ${LEAGUE_MAX} equipes.`;
      if (l.teams.some((t) => t.name.toLowerCase() === name.toLowerCase())) return `Já existe a equipe “${name}”. Use outro nome.`;
      if (l.teams.some((t) => t.number === number)) return `O número ${number} já está em uso.`;
      l.teams.push({
        id: l.nextId++,
        name,
        number,
        // whoever arrives late has what an average team has earned by then
        money: DIFFICULTIES[l.difficulty].money + earn(2500 * l.stage + 12000 * (l.season - 1), l.difficulty),
        garage: newGarage(),
        owned: [],
        judge: 20,
        prep: PREP_PER_EVENT,
        ready: false,
        points: 0,
        record: { w: 0, l: 0, t: 0 },
        trophies: [],
      });
      return l;
    }
    case 'leave':
      if (l.phase === 'evento') return 'Espere este evento acabar para sair.';
      l.teams.splice(seat, 1);
      return l;
    case 'prep':
      if (l.phase !== 'oficina' || mine.prep <= 0 || !PREP[a.what]) return 'Não há ações de preparação agora.';
      mine.prep--;
      mine.money += earn(PREP[a.what].money, l.difficulty);
      mine.judge = Math.min(100, mine.judge + PREP[a.what].judge);
      return l;
    case 'fit':
      if (l.phase !== 'oficina') return 'A oficina só abre entre os eventos.';
      return fit(mine, a.slot, a.part) ?? l;
    case 'ready':
      mine.ready = a.on === true;
      return l;
    case 'start': {
      if (l.phase !== 'oficina') return 'O evento já começou.';
      if (l.teams.length < LEAGUE_MIN) return `A carreira precisa de pelo menos ${LEAGUE_MIN} equipes.`;
      l.phase = 'evento';
      l.rooms = {};
      l.runs = [];
      openEvent(l, LEAGUE_EVENTS[l.stage], l.teams, l.season, l.difficulty);
      l.teams.forEach((t, i) => (l.event!.teams[i].rating = levelOf(t)));
      return done();
    }
    case 'report': {
      const run = `${a.match}/${String(a.run).slice(0, 24)}`;
      if (l.runs.includes(run)) return l0;
      const m = find(a.match);
      if (!m) return 'Essa partida já tem resultado.';
      if (!fineLine(a.line?.red) || !fineLine(a.line?.blue)) return 'Placar inválido.';
      l.runs = [...l.runs, run].slice(-RUNS_KEPT);
      record(l, m, { red: cut(a.line.red), blue: cut(a.line.blue) });
      return done();
    }
    case 'draw': {
      const m = find(a.match);
      if (!m) return 'Essa partida já tem resultado.';
      record(l, m, drawMatch(l, m.red, m.blue));
      return done();
    }
    case 'pick':
      if (!e || !playerPicks(e, seat) || !eligible(e).some((r) => r.team === a.who)) return 'Essa equipe não pode ser convidada agora.';
      invite(l, a.who);
      settleOthers(l);
      return done();
    case 'answer':
      if (!e?.selection || e.selection.offer === null || e.selection.to !== seat) return 'Não há convite para a sua equipe.';
      reply(l, a.accept === true);
      settleOthers(l);
      return done();
    case 'decide': {
      const s = e?.phase === 'selection' ? e.selection : null;
      if (!e || !s) return 'Não há nada para decidir agora.';
      if (s.offer !== null) reply(l, true);
      else invite(l, eligible(e)[0].team);
      settleOthers(l);
      return done();
    }
    case 'next':
      if (l.phase === 'evento') {
        if (e?.phase !== 'done') return 'O evento ainda não acabou.';
        l.event = null;
        l.rooms = {};
        if (l.stage === LEAGUE_EVENTS.length - 1) {
          l.phase = 'fim';
          return l;
        }
        l.stage++;
      } else if (l.phase === 'fim') {
        l.season++;
        l.stage = 0;
        for (const t of l.teams) {
          t.points = 0;
          t.judge = Math.round(t.judge / 2);
          t.money += earn(SEASON_PAY, l.difficulty);
        }
      } else return 'Comece o evento primeiro.';
      l.phase = 'oficina';
      for (const t of l.teams) {
        t.prep = PREP_PER_EVENT;
        t.ready = false;
      }
      return l;
  }
}

/** force stored data onto a league, or null when it is not whole */
export function coerceLeague(raw: unknown): League | null {
  if (!raw || typeof raw !== 'object') return null;
  const l = raw as League;
  const num = (...xs: unknown[]): boolean => xs.every((x) => typeof x === 'number' && Number.isFinite(x));
  if (l.v !== 1 || !num(l.rev, l.rng, l.season, l.stage, l.nextId) || typeof l.name !== 'string' || !['oficina', 'evento', 'fim'].includes(l.phase)) return null;
  if (LEAGUE_EVENTS[l.stage] === undefined || !Array.isArray(l.teams) || l.teams.length > LEAGUE_MAX || !Array.isArray(l.runs) || !l.rooms || typeof l.rooms !== 'object') return null;
  const whole = l.teams.every(
    (t) =>
      !!t &&
      num(t.id, t.number, t.money, t.judge, t.prep, t.points, t.record?.w, t.record?.l, t.record?.t) &&
      typeof t.name === 'string' &&
      Array.isArray(t.trophies) &&
      coerceGarage(t.garage, t.owned) !== null,
  );
  if (!whole || (l.phase === 'evento') !== !!l.event) return null;
  if (l.event && (!eventOk(l.event) || (l.event.humans ?? 1) !== l.teams.length || l.event.def !== LEAGUE_EVENTS[l.stage])) return null;
  return clone({
    ...l,
    difficulty: difficultyOf(l.difficulty),
    teams: l.teams.map((t) => ({ ...t, ...coerceGarage(t.garage, t.owned)!, money: t.money + (t.owned ? 0 : OLD_SAVE_BONUS) })),
  });
}

export const leagueEventName = (l: League): string => EVENTS[LEAGUE_EVENTS[l.stage]].name;
