import type { Alliance, RobotSpec } from '../types';
import { nextRandom } from '../math';
import { BB_HOOD_DEFAULT_DEG, BB_RP, BB_STORAGE_MAX, bbMassLimits } from '../games/biobuzz/config';
import { bbCoerceSpec } from '../games/biobuzz/robotConfig';
import { BB_STARTER_BOTS } from '../games/biobuzz/presets';
import type { AllianceLine, MatchLine } from './headless';
import { MATCH_TABLE, type TableRow } from './matchTable';

/**
 * CAREER MODE — an FTC season as plain JSON and pure functions. No DOM, no storage, no clock:
 * every call takes a `Career` and returns a new one, and all of its chance comes from `rng`.
 *
 * What is the Competition Manual's (TU14) and is cited where it is used: ranking points and
 * ranking order (Tables 10-2, 13-1), alliance selection (13.7.1), how many alliances (Table 13-2),
 * the double elimination brackets (13.7.4, 13.7.5) and advancement points (4.1). What is this
 * game's own: the money, the garage, the preparation actions, the number of teams and spots at an
 * event, and the rival teams, which are invented.
 */

export type Tier = 'easy' | 'medium' | 'hard';

export interface Team {
  id: number;
  number: number;
  name: string;
  /** 0..100: how well its drivers drive */
  rating: number;
  /** 0..100: how it does in front of the judges */
  judge: number;
}

export type EventPhase = 'quals' | 'selection' | 'playoffs' | 'done';

export interface QualMatch {
  red: [number, number];
  blue: [number, number];
  line: MatchLine | null;
}

/** a bracket seat: an alliance by seed, or the winner/loser of an earlier match */
export type Slot = { seed: number } | { win: number } | { lose: number };

export interface PlayoffMatch {
  red: Slot;
  blue: Slot;
  /** alliance seeds (0-based), once known */
  redA: number | null;
  blueA: number | null;
  line: MatchLine | null;
  winner: number | null;
  /** ties are replayed until somebody wins (13.7.2) */
  ties: number;
}

export interface Selection {
  leads: number[];
  picks: (number | null)[];
  declined: number[];
  /** the alliance that has invited the player and is waiting for an answer */
  offer: number | null;
}

export interface AwardLine {
  team: number;
  award: string;
  place: number;
  pts: number;
}

export interface AdvanceRow {
  team: number;
  qual: number;
  alliance: number;
  playoff: number;
  awards: number;
  total: number;
  advanced: boolean;
}

export interface CareerEvent {
  def: number;
  teams: Team[];
  phase: EventPhase;
  quals: QualMatch[];
  selection: Selection | null;
  bracket: PlayoffMatch[];
  /** alliance seeds, best first, once the bracket is over */
  placing: number[];
  awards: AwardLine[];
  advance: AdvanceRow[];
  /** money this event paid, for the closing screen */
  earned: number;
}

export interface Garage {
  motor: number;
  drive: number;
  launcher: number;
  intake: number;
  lift: number;
}

export interface Trophy {
  season: number;
  event: string;
  what: string;
}

export interface Career {
  v: 1;
  rng: number;
  team: { name: string; number: number };
  season: number;
  money: number;
  garage: Garage;
  judge: number;
  /** preparation actions left before the current event */
  prep: number;
  /** the programmed AUTO the robot runs, or null to drive nothing in AUTO */
  autoId: string | null;
  event: CareerEvent | null;
  /** the event to enter next, or null when the season is over */
  next: number | null;
  record: { w: number; l: number; t: number };
  trophies: Trophy[];
}

export interface EventDef {
  name: string;
  teams: number;
  rounds: number;
  spots: number;
  rating: [number, number];
}

/** teams are multiples of four, so every round seats everybody and nobody plays a SURROGATE match */
export const EVENTS: readonly EventDef[] = [
  { name: 'Seletiva 1', teams: 16, rounds: 5, spots: 4, rating: [10, 62] },
  { name: 'Seletiva 2', teams: 20, rounds: 5, spots: 5, rating: [15, 68] },
  { name: 'Campeonato Regional', teams: 24, rounds: 6, spots: 4, rating: [35, 85] },
  { name: 'FIRST Championship', teams: 32, rounds: 6, spots: 0, rating: [52, 100] },
];
export const PREP_PER_EVENT = 3;
export const PLAYER = 0;
export const CAREER_NAME_MAX = 24;

// ── chance ──────────────────────────────────────────────────────────────────

function roll(c: Career): number {
  const n = nextRandom(c.rng);
  c.rng = n.state;
  return n.value;
}
const between = (c: Career, a: number, b: number): number => a + roll(c) * (b - a);
function shuffle<T>(c: Career, xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(roll(c) * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

// ── the garage ──────────────────────────────────────────────────────────────

export interface UpgradeDef {
  key: keyof Garage;
  label: string;
  levels: { name: string; cost: number }[];
}

export const UPGRADES: readonly UpgradeDef[] = [
  {
    key: 'motor',
    label: 'Motores',
    levels: [
      { name: '286 rpm', cost: 0 },
      { name: '360 rpm', cost: 400 },
      { name: '440 rpm', cost: 800 },
      { name: '520 rpm', cost: 1400 },
    ],
  },
  {
    key: 'drive',
    label: 'Tração',
    levels: [
      { name: 'Tanque', cost: 0 },
      { name: 'Mecanum', cost: 700 },
      { name: 'Swerve', cost: 1800 },
    ],
  },
  {
    key: 'launcher',
    label: 'Lançador',
    levels: [
      { name: 'Fixo', cost: 0 },
      { name: 'Torre', cost: 1000 },
      { name: 'Torre dupla', cost: 2000 },
    ],
  },
  {
    key: 'intake',
    label: 'Coletor',
    levels: [
      { name: 'Frente', cost: 0 },
      { name: 'Frente e trás', cost: 600 },
    ],
  },
  {
    key: 'lift',
    label: 'Elevador para FLOWER',
    levels: [
      { name: 'Sem elevador', cost: 0 },
      { name: 'Box tube atrás', cost: 900 },
    ],
  },
];

/** the robot a garage builds: the StarterBot with its parts swapped, through dsim's own coercer */
export function careerSpec(c: Pick<Career, 'team' | 'garage'>): RobotSpec {
  const g = c.garage;
  const base = BB_STARTER_BOTS[0];
  const drivetrain = (['tank', 'mecanum', 'swerve'] as const)[g.drive];
  const kind = (['dumper', 'turret', 'twinturret'] as const)[g.launcher];
  const mount = kind === 'dumper' ? 'front' : kind === 'turret' ? 'center' : 'right';
  const spec: RobotSpec = {
    ...base,
    name: c.team.name,
    teamName: c.team.name,
    teamNumber: c.team.number,
    drivetrain,
    driveRpm: [286, 360, 440, 520][g.motor],
    ballStorage: BB_STORAGE_MAX,
    scoreMode: kind,
    shooterMount: mount,
    intakeMount: g.intake > 0 ? 'frontback' : 'front',
    bbMech: {
      launcher:
        kind === 'twinturret'
          ? { kind, mount: 'right', mount2: 'left', hoodDeg: BB_HOOD_DEFAULT_DEG }
          : { kind, mount, hoodDeg: BB_HOOD_DEFAULT_DEG },
      lift: g.lift > 0 ? { kind: 'vslide', mount: 'back' } : null,
      intake: { kind: 'sweeper' },
    },
  };
  return bbCoerceSpec({ ...spec, massLb: bbMassLimits(spec).min });
}

export function nextUpgrade(c: Career, key: keyof Garage): { name: string; cost: number } | null {
  return UPGRADES.find((u) => u.key === key)?.levels[c.garage[key] + 1] ?? null;
}

export function buyUpgrade(c0: Career, key: keyof Garage): Career {
  const up = nextUpgrade(c0, key);
  if (!up || up.cost > c0.money) return c0;
  const c = clone(c0);
  c.money -= up.cost;
  c.garage[key]++;
  return c;
}

export type PrepAction = 'sponsor' | 'portfolio' | 'outreach';
export const PREP: Record<PrepAction, { label: string; money: number; judge: number }> = {
  sponsor: { label: 'Buscar patrocínio', money: 350, judge: 0 },
  portfolio: { label: 'Trabalhar no portfólio', money: 0, judge: 14 },
  outreach: { label: 'Fazer divulgação', money: 150, judge: 8 },
};

export function prepare(c0: Career, a: PrepAction): Career {
  if (c0.prep <= 0 || c0.event) return c0;
  const c = clone(c0);
  c.prep--;
  c.money += PREP[a].money;
  c.judge = Math.min(100, c.judge + PREP[a].judge);
  return c;
}

// ── a new career, a new season ──────────────────────────────────────────────

export function newCareer(name: string, number: number, seed: number): Career {
  return {
    v: 1,
    rng: seed | 0,
    team: { name: name.trim().slice(0, CAREER_NAME_MAX) || 'Minha equipe', number },
    season: 1,
    money: 800,
    garage: { motor: 0, drive: 0, launcher: 0, intake: 0, lift: 0 },
    judge: 20,
    prep: PREP_PER_EVENT,
    autoId: null,
    event: null,
    next: 0,
    record: { w: 0, l: 0, t: 0 },
    trophies: [],
  };
}

export function newSeason(c0: Career): Career {
  if (c0.next !== null || c0.event) return c0;
  const c = clone(c0);
  c.season++;
  c.next = 0;
  c.prep = PREP_PER_EVENT;
  c.judge = Math.round(c.judge / 2);
  c.money += 500;
  return c;
}

// invented teams: numbers from a block FIRST has not assigned
const NAME_A = ['Capivara', 'Tatu', 'Onça', 'Tucano', 'Sabiá', 'Guará', 'Jacaré', 'Arara', 'Boto', 'Quati', 'Ipê', 'Cerrado', 'Mangue', 'Pampa', 'Sertão', 'Aurora'];
const NAME_B = ['Mecânica', 'Robótica', 'Binária', 'Elétrica', 'de Aço', 'Digital', 'Turbo', 'Quântica'];

function makeTeams(c: Career, def: EventDef): Team[] {
  const names = shuffle(c, NAME_A.flatMap((a) => NAME_B.map((b) => `${a} ${b}`)));
  const [lo, hi] = def.rating;
  const lift = (c.season - 1) * 4;
  const teams: Team[] = [{ id: PLAYER, number: c.team.number, name: c.team.name, rating: 0, judge: c.judge }];
  const used = new Set([c.team.number]);
  for (let id = 1; id < def.teams; id++) {
    let number = 0;
    do number = 70000 + Math.floor(roll(c) * 20000);
    while (used.has(number));
    used.add(number);
    const rating = Math.min(100, Math.round(between(c, lo, hi) + lift));
    teams.push({ id, number, name: names[id], rating, judge: Math.round(between(c, 10, 40) + rating * 0.4) });
  }
  return teams;
}

export function enterEvent(c0: Career): Career {
  if (c0.event || c0.next === null) return c0;
  const c = clone(c0);
  const di = c0.next;
  const def = EVENTS[di];
  const teams = makeTeams(c, def);
  const quals: QualMatch[] = [];
  let last: number[] = [];
  for (let r = 0; r < def.rounds; r++) {
    let ids = shuffle(c, teams.map((t) => t.id));
    // nobody plays the last match of one round and the first of the next
    for (let k = 0; k < 20 && ids.slice(0, 4).some((x) => last.includes(x)); k++) ids = shuffle(c, ids);
    for (let i = 0; i < ids.length; i += 4) {
      quals.push({ red: [ids[i], ids[i + 1]], blue: [ids[i + 2], ids[i + 3]], line: null });
    }
    last = ids.slice(-4);
  }
  c.event = { def: di, teams, phase: 'quals', quals, selection: null, bracket: [], placing: [], awards: [], advance: [], earned: 0 };
  settleOthers(c);
  return c;
}

// ── matches nobody drives ───────────────────────────────────────────────────

export function tierOf(rating: number): Tier {
  return rating < 40 ? 'easy' : rating < 72 ? 'medium' : 'hard';
}

/** a team has good and bad matches: its level this match is its rating, give or take ten */
const tierToday = (c: Career, t: Team): Tier => tierOf(t.rating + between(c, -10, 10));

const TIERS: readonly Tier[] = ['easy', 'medium', 'hard'];
export const pairKey = (a: Tier, b: Tier): string => [a, b].sort((x, y) => TIERS.indexOf(x) - TIERS.indexOf(y)).join('+');

/** one alliance's result, drawn from the matches dsim has already played (`matchTable.ts`) */
function drawLine(c: Career, a: Team, b: Team): AllianceLine {
  const rows = MATCH_TABLE[pairKey(tierToday(c, a), tierToday(c, b))];
  const [pts, foul, swarmPts, tips, auto]: TableRow = rows[Math.floor(roll(c) * rows.length)];
  return { total: pts + foul, foul, swarmPts, tips, auto };
}

function drawMatch(c: Career, red: number[], blue: number[]): MatchLine {
  const t = c.event!.teams;
  const pair = (ids: number[]): AllianceLine => drawLine(c, t[ids[0]], t[ids[1] ?? ids[0]]);
  return { red: pair(red), blue: pair(blue) };
}

// ── ranking (Tables 10-2 and 13-1) ──────────────────────────────────────────

export function rankPoints(line: MatchLine, a: Alliance): number {
  const me = line[a];
  const opp = line[a === 'red' ? 'blue' : 'red'];
  return (
    (me.total > opp.total ? BB_RP.win : me.total === opp.total ? BB_RP.tie : 0) +
    (me.swarmPts >= BB_RP.swarm ? 1 : 0) +
    (me.tips >= BB_RP.pollinator1 ? 1 : 0) +
    (me.tips >= BB_RP.pollinator2 ? 1 : 0)
  );
}

export interface RankRow {
  team: number;
  rank: number;
  played: number;
  w: number;
  l: number;
  t: number;
  rs: number;
  pts: number;
  tips: number;
  auto: number;
}

export function ranking(e: CareerEvent): RankRow[] {
  const rows = e.teams.map((t) => ({ team: t.id, rank: 0, played: 0, w: 0, l: 0, t: 0, rs: 0, pts: 0, tips: 0, auto: 0 }));
  for (const m of e.quals) {
    if (!m.line) continue;
    for (const a of ['red', 'blue'] as const) {
      const me = m.line[a];
      const opp = m.line[a === 'red' ? 'blue' : 'red'];
      for (const id of m[a]) {
        const r = rows[id];
        r.played++;
        r.rs += rankPoints(m.line, a);
        r.pts += me.total - me.foul;
        r.tips += me.tips;
        r.auto += me.auto;
        if (me.total > opp.total) r.w++;
        else if (me.total < opp.total) r.l++;
        else r.t++;
      }
    }
  }
  for (const r of rows) {
    const n = Math.max(1, r.played);
    r.rs /= n;
    r.pts /= n;
    r.tips /= n;
    r.auto /= n;
  }
  // 5th: "random sort by the event management software" — the team number, which is random here
  const num = (id: number): number => (e.teams[id].number * 7919) % 10007;
  rows.sort((x, y) => y.rs - x.rs || y.pts - x.pts || y.tips - x.tips || y.auto - x.auto || num(x.team) - num(y.team));
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

// ── the player's next match ─────────────────────────────────────────────────

export interface PlayerMatch {
  kind: 'qual' | 'playoff';
  label: string;
  /** index into `quals` or `bracket` */
  index: number;
  alliance: Alliance;
  partner: Team;
  opponents: [Team, Team];
  /** a playoff match being replayed after a tie */
  replayOf: number;
}

const sideOf = (m: QualMatch, id: number): Alliance | null => (m.red.includes(id) ? 'red' : m.blue.includes(id) ? 'blue' : null);
const membersOf = (e: CareerEvent, seed: number): number[] => {
  const s = e.selection!;
  const p = s.picks[seed];
  return p === null || p === undefined ? [s.leads[seed]] : [s.leads[seed], p];
};
export const playerSeed = (e: CareerEvent): number => (e.selection ? e.selection.leads.findIndex((_, i) => membersOf(e, i).includes(PLAYER)) : -1);
export { membersOf };

export function playerMatch(c: Career): PlayerMatch | null {
  const e = c.event;
  if (!e) return null;
  if (e.phase === 'quals') {
    const index = e.quals.findIndex((m) => !m.line && sideOf(m, PLAYER));
    if (index < 0) return null;
    const m = e.quals[index];
    const alliance = sideOf(m, PLAYER)!;
    const opp = m[alliance === 'red' ? 'blue' : 'red'];
    return {
      kind: 'qual',
      label: `Classificatória ${index + 1}`,
      index,
      alliance,
      partner: e.teams[m[alliance].find((x) => x !== PLAYER)!],
      opponents: [e.teams[opp[0]], e.teams[opp[1]]],
      replayOf: 0,
    };
  }
  if (e.phase === 'playoffs') {
    const mine = playerSeed(e);
    if (mine < 0) return null;
    const index = e.bracket.findIndex((m) => m.winner === null && (m.redA === mine || m.blueA === mine) && m.redA !== null && m.blueA !== null);
    if (index < 0) return null;
    const m = e.bracket[index];
    const alliance: Alliance = m.redA === mine ? 'red' : 'blue';
    const opp = membersOf(e, (alliance === 'red' ? m.blueA : m.redA)!);
    const partner = membersOf(e, mine).find((x) => x !== PLAYER) ?? opp[0];
    return {
      kind: 'playoff',
      label: matchName(e, index),
      index,
      alliance,
      partner: e.teams[partner],
      opponents: [e.teams[opp[0]], e.teams[opp[1] ?? opp[0]]],
      replayOf: m.ties,
    };
  }
  return null;
}

/** the final is the last bracket match, or the last two when it needed a second */
export function matchName(e: CareerEvent, index: number): string {
  const base = bracketFor(e.selection!.leads.length).length;
  return index < base - 1 ? `Playoff ${index + 1}` : index === base - 1 ? 'Final' : 'Final, jogo 2';
}

/** WRITE DOWN THE PLAYER'S RESULT and play on to their next decision. */
export function recordMatch(c0: Career, line: MatchLine): Career {
  const pm = playerMatch(c0);
  if (!pm) return c0;
  const c = clone(c0);
  const e = c.event!;
  const me = line[pm.alliance].total;
  const opp = line[pm.alliance === 'red' ? 'blue' : 'red'].total;
  if (me > opp) c.record.w++;
  else if (me < opp) c.record.l++;
  else c.record.t++;
  pay(c, 50 + (me > opp ? 80 : 0));
  if (pm.kind === 'qual') e.quals[pm.index].line = line;
  else finishPlayoff(e, pm.index, line);
  settleOthers(c);
  return c;
}

function pay(c: Career, n: number): void {
  c.money += n;
  if (c.event) c.event.earned += n;
}

/** play everything that does not need the player */
function settleOthers(c: Career): void {
  const e = c.event!;
  if (e.phase === 'quals') {
    for (const m of e.quals) {
      if (m.line) continue;
      if (sideOf(m, PLAYER)) return;
      m.line = drawMatch(c, m.red, m.blue);
    }
    e.phase = 'selection';
    e.selection = { leads: [], picks: [], declined: [], offer: null };
    runSelection(c);
  }
  if (e.phase === 'playoffs') runBracket(c);
}

// ── alliance selection (13.7.1, Table 13-2) ─────────────────────────────────

export function allianceCount(teams: number): number {
  return teams <= 10 ? 2 : teams <= 20 ? 4 : teams <= 40 ? 6 : 8;
}

const takenIn = (s: Selection): Set<number> => new Set([...s.leads, ...s.picks.filter((x): x is number => x !== null)]);

/** who the alliance on the clock may invite, best ranked first */
export function eligible(e: CareerEvent): RankRow[] {
  const s = e.selection;
  if (!s) return [];
  const taken = takenIn(s);
  return ranking(e).filter((r) => !taken.has(r.team) && !s.declined.includes(r.team));
}

/** is it the player's turn to invite somebody? */
export function playerPicks(e: CareerEvent): boolean {
  const s = e.selection;
  return e.phase === 'selection' && !!s && s.offer === null && s.leads.length > s.picks.length && s.leads[s.leads.length - 1] === PLAYER;
}

function runSelection(c: Career): void {
  const e = c.event!;
  const s = e.selection!;
  const n = allianceCount(e.teams.length);
  while (e.phase === 'selection') {
    if (s.leads.length === s.picks.length) {
      if (s.leads.length === n) {
        e.phase = 'playoffs';
        e.bracket = bracketFor(n);
        return;
      }
      // the highest ranked team still free leads the next alliance: accepting an invitation is
      // what promotes everybody below, and that falls out of asking again every time
      const taken = takenIn(s);
      s.leads.push(ranking(e).find((r) => !taken.has(r.team))!.team);
    }
    if (s.leads[s.leads.length - 1] === PLAYER || s.offer !== null) return;
    // an AI captain scouts: driving first, then rank. It has seen the player play too.
    const free = eligible(e);
    const rows = ranking(e);
    const top = Math.max(1, ...rows.map((r) => r.pts));
    const value = (r: RankRow): number => (r.team === PLAYER ? (100 * r.pts) / top : e.teams[r.team].rating) - r.rank + between(c, -8, 8);
    const best = free.map((r) => ({ id: r.team, v: value(r) })).sort((x, y) => y.v - x.v)[0];
    if (best.id === PLAYER) {
      s.offer = s.leads.length - 1;
      return;
    }
    s.picks.push(best.id);
  }
}

/** the player, as captain, invites a team */
export function pickPartner(c0: Career, team: number): Career {
  if (!c0.event || !playerPicks(c0.event) || !eligible(c0.event).some((r) => r.team === team)) return c0;
  const c = clone(c0);
  c.event!.selection!.picks.push(team);
  runSelection(c);
  settleOthers(c);
  return c;
}

/** the player answers an invitation. A team that declines cannot be invited again, but may lead. */
export function answerOffer(c0: Career, accept: boolean): Career {
  const s0 = c0.event?.selection;
  if (!s0 || s0.offer === null) return c0;
  const c = clone(c0);
  const s = c.event!.selection!;
  s.offer = null;
  if (accept) s.picks.push(PLAYER);
  else s.declined.push(PLAYER);
  runSelection(c);
  settleOthers(c);
  return c;
}

// ── the bracket (13.7.4, 13.7.5) ────────────────────────────────────────────

const W = (n: number): Slot => ({ win: n - 1 });
const L = (n: number): Slot => ({ lose: n - 1 });
const A = (n: number): Slot => ({ seed: n - 1 });
/** [red, blue] per match, numbered as the manual's figures number them. The last is the final;
 * a second final is appended when the alliance from the lower bracket wins the first. */
const BRACKETS: Record<number, [Slot, Slot][]> = {
  2: [[A(1), A(2)]],
  4: [
    [A(1), A(4)],
    [A(2), A(3)],
    [L(1), L(2)],
    [W(1), W(2)],
    [L(4), W(3)],
    [W(4), W(5)],
  ],
  6: [
    [A(4), A(5)],
    [A(3), A(6)],
    [A(1), W(1)],
    [A(2), W(2)],
    [L(3), L(2)],
    [L(4), L(1)],
    [W(3), W(4)],
    [W(6), W(5)],
    [L(7), W(8)],
    [W(7), W(9)],
  ],
};

export function bracketFor(n: number): PlayoffMatch[] {
  return BRACKETS[n].map(([red, blue]) => ({ red, blue, redA: null, blueA: null, line: null, winner: null, ties: 0 }));
}

const seatOf = (e: CareerEvent, s: Slot): number | null => {
  if ('seed' in s) return s.seed;
  const m = e.bracket['win' in s ? s.win : s.lose];
  if (m.winner === null) return null;
  return 'win' in s ? m.winner : m.winner === m.redA ? m.blueA : m.redA;
};

function finishPlayoff(e: CareerEvent, i: number, line: MatchLine): void {
  const m = e.bracket[i];
  if (line.red.total === line.blue.total) {
    m.ties++;
    return;
  }
  m.line = line;
  m.winner = line.red.total > line.blue.total ? m.redA : m.blueA;
}

function runBracket(c: Career): void {
  const e = c.event!;
  const mine = playerSeed(e);
  const base = bracketFor(e.selection!.leads.length).length;
  for (let i = 0; i < e.bracket.length; i++) {
    const m = e.bracket[i];
    if (m.winner === null) {
      m.redA = seatOf(e, m.red);
      m.blueA = seatOf(e, m.blue);
      if (m.redA === mine || m.blueA === mine) return;
      while (m.winner === null) finishPlayoff(e, i, drawMatch(c, membersOf(e, m.redA!), membersOf(e, m.blueA!)));
    }
    // red comes to the final undefeated, so it must be beaten twice
    if (i === base - 1 && base > 1 && e.bracket.length === base && m.winner === m.blueA) {
      e.bracket.push({ red: { seed: m.redA! }, blue: { seed: m.blueA! }, redA: null, blueA: null, line: null, winner: null, ties: 0 });
    }
  }
  const loser = (m: PlayoffMatch): number => (m.winner === m.redA ? m.blueA : m.redA)!;
  const final = e.bracket[e.bracket.length - 1];
  e.placing = [final.winner!, loser(final)];
  if (base === 6) e.placing.push(loser(e.bracket[4]), loser(e.bracket[2]));
  if (base === 10) e.placing.push(loser(e.bracket[8]), loser(e.bracket[7]));
  closeEvent(c);
}

// ── awards and advancement (Table 6-1, section 4.1) ─────────────────────────

/** inverse error function: Newton on a series, plenty for a number that is rounded up */
export function invErf(y: number): number {
  const erf = (x: number): number => {
    let term = x;
    let sum = x;
    for (let n = 1; n < 80; n++) {
      term *= (-x * x) / n;
      sum += term / (2 * n + 1);
    }
    return (2 / Math.sqrt(Math.PI)) * sum;
  };
  let x = 0;
  for (let i = 0; i < 60; i++) x -= (erf(x) - y) / ((2 / Math.sqrt(Math.PI)) * Math.exp(-x * x));
  return x;
}

/** 4.1.1: 16 points for the top rank down to 2, spread normally */
export function qualPoints(rank: number, teams: number): number {
  const alpha = 1.07;
  const v = (invErf((teams - 2 * rank + 2) / (alpha * teams)) * 7) / invErf(1 / alpha) + 9;
  return Math.ceil(v - 1e-9);
}

function closeEvent(c: Career): void {
  const e = c.event!;
  const def = EVENTS[e.def];
  const rows = ranking(e);
  const n = e.teams.length;
  // the player's preparation is what the judges see now, not what they saw at check-in
  e.teams[PLAYER].judge = c.judge;
  const places = n <= 10 ? 1 : n <= 20 ? 2 : 3;
  const given = new Set<number>();
  const give = (award: string, order: number[], pts: number[]): void => {
    for (const p of pts) {
      const team = order.find((t) => !given.has(t));
      if (team === undefined) return;
      given.add(team);
      e.awards.push({ team, award, place: pts.indexOf(p) + 1, pts: p });
    }
  };
  const judged = e.teams.map((t) => ({ id: t.id, v: t.judge + between(c, -12, 12) })).sort((a, b) => b.v - a.v).map((x) => x.id);
  const byAuto = [...rows].sort((a, b) => b.auto - a.auto).map((r) => r.team);
  give('Inspire', judged, [60, 30, 15].slice(0, places));
  const other = n <= 20 ? [12] : [12, 6];
  give('Control', byAuto, other);
  give('Think', judged, other);

  const s = e.selection!;
  const playoff = [40, 20, 10, 5];
  const adv: AdvanceRow[] = rows.map((r) => {
    const lead = s.leads.indexOf(r.team);
    const pick = s.picks.indexOf(r.team);
    const seed = lead >= 0 ? lead : pick;
    const place = seed >= 0 ? e.placing.indexOf(seed) : -1;
    const awards = e.awards.filter((a) => a.team === r.team).reduce((t, a) => t + a.pts, 0);
    const row = { team: r.team, qual: qualPoints(r.rank, n), alliance: seed >= 0 ? 20 - seed : 0, playoff: place >= 0 ? playoff[place] : 0, awards, total: 0, advanced: false };
    row.total = row.qual + row.alliance + row.playoff + row.awards;
    return row;
  });
  const rank = new Map(rows.map((r) => [r.team, r]));
  // Table 4-2, as far as it can separate two teams here
  adv.sort((a, b) => b.total - a.total || b.awards - a.awards || b.playoff - a.playoff || b.alliance - a.alliance || b.qual - a.qual || rank.get(b.team)!.pts - rank.get(a.team)!.pts);
  adv.forEach((r, i) => (r.advanced = i < def.spots));
  e.advance = adv;
  e.phase = 'done';

  const mine = playerSeed(e);
  const place = mine >= 0 ? e.placing.indexOf(mine) : -1;
  pay(c, 200 + (place === 0 ? 1000 : place === 1 ? 500 : place > 1 ? 250 : 0));
  if (place === 0) c.trophies.push({ season: c.season, event: def.name, what: 'Aliança vencedora' });
  if (place === 1) c.trophies.push({ season: c.season, event: def.name, what: 'Aliança finalista' });
  for (const a of e.awards) {
    if (a.team !== PLAYER) continue;
    pay(c, a.pts * 12);
    c.trophies.push({ season: c.season, event: def.name, what: `${a.award} Award, ${a.place}º lugar` });
  }
}

/** leave a finished event: on to the next level, a second try, or the end of the season */
export function leaveEvent(c0: Career): Career {
  const e = c0.event;
  if (!e || e.phase !== 'done') return c0;
  const c = clone(c0);
  const through = e.advance.find((r) => r.team === PLAYER)!.advanced;
  c.event = null;
  c.prep = PREP_PER_EVENT;
  c.next = e.def === 3 ? null : through ? (e.def < 2 ? 2 : 3) : e.def === 0 ? 1 : null;
  return c;
}

/** force stored data onto a career, or null. The save is this device's own, so the test is "is it
 * whole", not "is it honest": a blob that does not carry every part starts a new career. */
export function coerceCareer(raw: unknown): Career | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Career;
  const num = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x);
  if (c.v !== 1 || !num(c.rng) || !num(c.season) || !num(c.money) || !num(c.judge) || !num(c.prep)) return null;
  if (!c.team || typeof c.team.name !== 'string' || !num(c.team.number)) return null;
  if (!c.garage || !UPGRADES.every((u) => Number.isInteger(c.garage[u.key]) && !!u.levels[c.garage[u.key]])) return null;
  if (!c.record || !Array.isArray(c.trophies)) return null;
  if (c.next !== null && !EVENTS[c.next]) return null;
  if (c.event) {
    const e = c.event;
    const def = EVENTS[e.def];
    if (!def || !Array.isArray(e.teams) || e.teams.length !== def.teams) return null;
    if (!e.teams.every((t, i) => !!t && t.id === i && num(t.number) && typeof t.name === 'string' && num(t.rating) && num(t.judge))) return null;
    const seat = (x: unknown): boolean => Number.isInteger(x) && !!e.teams[x as number];
    const pair = (x: unknown): boolean => Array.isArray(x) && x.length === 2 && x.every(seat);
    if (!Array.isArray(e.quals) || !e.quals.every((m) => !!m && pair(m.red) && pair(m.blue))) return null;
    if (![e.bracket, e.placing, e.awards, e.advance].every(Array.isArray)) return null;
    if (e.phase !== 'quals') {
      const s = e.selection;
      if (!s || !Array.isArray(s.leads) || !Array.isArray(s.picks) || !Array.isArray(s.declined) || !s.leads.every(seat)) return null;
      if (e.phase !== 'selection' && (s.leads.length !== allianceCount(e.teams.length) || e.bracket.length === 0)) return null;
      if (e.phase === 'done' && !e.advance.some((r) => r?.team === PLAYER)) return null;
    }
  }
  return { ...c, autoId: typeof c.autoId === 'string' ? c.autoId : null };
}
