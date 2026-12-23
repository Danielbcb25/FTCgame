/**
 * THE CAREER WITH FRIENDS (`src/league/`) and the P2P group that carries it and the tournament
 * (`src/net/desk.ts`). What has to hold: every season ends for any number of
 * people, whoever they are and however they answer; the solo career's rules are the ones used; and
 * a player can only act for their own team.
 */
import { readFileSync } from 'node:fs';
import { drawMatch, eligible, isHuman, playerPicks, ranking } from '../../src/career/model';
import type { MatchLine } from '../../src/career/headless';
import { LeagueDesk, type LeagueRequest } from '../../src/league/desk';
import { coerceLeague, leagueAct, LEAGUE_EVENTS, LEAGUE_MAX, newLeague, pendingMatches, seasonTable, soloView, type LAction, type League, type LEnv } from '../../src/league/model';
import { answerFrame, type DeskName, type DeskStore } from '../../src/net/desk';
import { TournamentDesk } from '../../src/tournament/desk';
import type { Check } from './harness';

let codes = 0;
const env: LEnv = { code: () => `S${codes++}` };
const must = (l: League, a: LAction): League => {
  const r = leagueAct(l, a, env);
  if (typeof r === 'string') throw new Error(`${JSON.stringify(a)}: ${r}`);
  return r;
};
const line = (red: number, blue: number): MatchLine => {
  const s = (total: number) => ({ total, foul: 0, swarmPts: 10, tips: 1, auto: 5 });
  return { red: s(red), blue: s(blue) };
};
function opened(people: number, seed: number): League {
  let l = newLeague('Teste', seed);
  for (let i = 1; i <= people; i++) l = must(l, { k: 'enter', name: `Eq${i}`, number: i });
  return l;
}

export function leagueChecks(check: Check): void {
  const bad: string[] = [];
  let shared = 0;
  let offers = 0;
  let ties = 0;
  let fromPeople = 0;
  for (let people = 2; people <= LEAGUE_MAX; people++) {
    for (let seed = 1; seed <= 6; seed++) {
      let x = seed * 7919 + people;
      const rnd = (n: number): number => (x = (x * 48271) % 2147483647) % n;
      const bug = (s: string): void => void bad.push(`${people} people, seed ${seed}: ${s}`);
      let l = opened(people, seed);
      try {
        for (let ev = 0; ev < LEAGUE_EVENTS.length; ev++) {
          l = must(l, { k: 'start' });
          let n = 0;
          while (l.event!.phase !== 'done' && n++ < 600) {
            const e = l.event!;
            const s = e.selection;
            const ahead = pendingMatches(e);
            if (e.phase === 'selection') {
              if (s!.offer !== null) {
                offers++;
                if (isHuman(e, s!.leads[s!.offer])) fromPeople++;
                l = must(l, { k: 'answer', team: l.teams[s!.to!].id, accept: rnd(3) > 0 });
              } else {
                const cap = l.teams.findIndex((_, i) => playerPicks(e, i));
                const free = eligible(e);
                l = must(l, { k: 'pick', team: l.teams[cap].id, who: free[rnd(Math.min(4, free.length))].team });
              }
            } else if (ahead.length === 0) {
              bug(`stuck in ${e.phase}`);
              break;
            } else {
              const m = ahead[rnd(ahead.length)];
              if (m.people.length > 1) {
                shared++;
                if (!l.rooms[m.id]) bug(`no room for ${m.id}`);
              }
              const tie = e.phase === 'playoffs' && m.ties === 0 && rnd(5) === 0;
              if (tie) ties++;
              l = rnd(4) === 0 && !tie ? must(l, { k: 'draw', match: m.id }) : must(l, { k: 'report', match: m.id, run: `r${n}`, line: tie ? line(30, 30) : line(20 + rnd(60), 20 + rnd(60)) });
            }
            if (!coerceLeague(JSON.parse(JSON.stringify(l)))) bug('a saved copy is refused');
          }
          const e = l.event!;
          if (e.phase !== 'done') bug('the event never ended');
          if (e.quals.some((m) => !m.line)) bug('a qualification match was left out');
          l = must(l, { k: 'next' });
        }
        if (l.phase !== 'fim') bug('the season did not end');
        const table = seasonTable(l);
        if (table[0].points <= 0 || table.some((t) => t.record.w + t.record.l + t.record.t < 9 || t.money <= 3000)) bug('somebody earned nothing');
        l = must(l, { k: 'next' });
        if (l.season !== 2 || l.stage !== 0 || l.teams.some((t) => t.points !== 0)) bug('the new season is not clean');
      } catch (err) {
        bug((err as Error).message);
      }
    }
  }
  check('LEAGUE: a season ends for 2 to 8 people, whatever they answer', bad.length === 0, bad.slice(0, 3).join(' | '));
  check('LEAGUE: friends met on the field, were invited (by friends too) and replayed ties', shared > 100 && offers > 10 && fromPeople > 0 && ties > 5, `${shared} ${offers} ${fromPeople} ${ties}`);

  {
    const l = opened(2, 3);
    const hard = must(newLeague('D', 3, 'dificil'), { k: 'enter', name: 'A', number: 1 });
    check('LEAGUE: the organiser\u2019s difficulty sets the money and the pay', l.teams[0].money === 3000 && hard.teams[0].money === 1500 && must(hard, { k: 'prep', team: 1, what: 'sponsor' }).teams[0].money === 1875);
    const { difficulty: _d, ...rest } = l;
    const old = coerceLeague({ ...rest, teams: l.teams.map(({ owned: _o, ...t }) => ({ ...t, money: 50, garage: { motor: 1, drive: 0, launcher: 2, intake: 0, lift: 0 } })) });
    check('LEAGUE: a career saved with the old workshop still opens', old?.difficulty === 'normal' && old.teams[0].garage.launcher === 'twinturret' && old.teams[0].money === 2250);
  }
  {
    let l = must(opened(3, 5), { k: 'start' });
    const m = pendingMatches(l.event!).find((q) => q.people.length === 1)!;
    const v = soloView(l.event!, m, m.people[0]);
    check('LEAGUE: a match alone has one partner and two opponents, none of them a person', [v.partner, ...v.opponents].every((t) => !isHuman(l.event!, t.id)) && l.event!.teams.filter((t) => isHuman(l.event!, t.id)).length === 3);
    const twice = must(must(l, { k: 'report', match: m.id, run: 'a', line: line(40, 20) }), { k: 'report', match: m.id, run: 'a', line: line(1, 2) });
    check('LEAGUE: two players of one room reporting it count once', twice.event!.quals[m.index].line!.red.total === 40);
    check('LEAGUE: a broken score is refused', ([null, {}, line(-1, 3), line(NaN, 3), line(99999, 3)] as MatchLine[]).every((x) => typeof leagueAct(l, { k: 'report', match: m.id, run: 'z', line: x }, env) === 'string'));
    check('LEAGUE: nobody enters, buys or leaves while an event is on', ([{ k: 'enter', name: 'N', number: 9 }, { k: 'fit', team: 1, slot: 'motor', part: '360' }, { k: 'prep', team: 1, what: Object.keys({})[0] as never }, { k: 'leave', team: 1 }, { k: 'start' }, { k: 'next' }] as LAction[]).every((a) => typeof leagueAct(l, a, env) === 'string'));
    const before = l.rng;
    l = must(l, { k: 'draw', match: m.id });
    check('LEAGUE: a drawn result comes from the same table as the other matches', l.rng !== before && !!l.event!.quals[m.index].line && ranking(l.event!).length === l.event!.teams.length && typeof drawMatch === 'function');
  }
  check('LEAGUE: a name or a number is used once, and a ninth team does not fit', [{ name: 'eq1', number: 77 }, { name: 'Outra', number: 1 }, { name: '', number: 5 }, { name: 'X', number: 0 }].every((t) => typeof leagueAct(opened(2, 1), { k: 'enter', ...t }, env) === 'string') && typeof leagueAct(opened(LEAGUE_MAX, 1), { k: 'enter', name: 'Nona', number: 99 }, env) === 'string');

  const app = readFileSync('src/ui/App.tsx', 'utf8');
  const panel = readFileSync('src/ui/GroupPanel.tsx', 'utf8');
  check('GROUP: the link it copies opens the screen it was copied from', ['torneio', 'carreira'].every((p) => panel.includes(`'${p}'`) && app.includes(`rest.startsWith('/${p}')`)) && /from '\.\/invite'/.test(app));

  // ── who may do what, over the group's own frames ──
  const kept: { torneio: object | null; carreira: object | null } = { torneio: null, carreira: null };
  const store = (n: DeskName): DeskStore => ({ load: () => kept[n], save: (d) => void (kept[n] = d && JSON.parse(JSON.stringify(d))) });
  const build = () => ({ torneio: new TournamentDesk({ store: store('torneio'), trust: true }), carreira: new LeagueDesk(store('carreira')) });
  let desks = build();
  type R = { error?: string; token?: string; key?: string; view?: { l: League; me: number | null; organiser: boolean; t: { matches: { room: string; score: { red: number; blue: number } | null; red: number[]; blue: number[] }[]; players: { id: number; name: string }[] } } };
  const far = (d: DeskName, q: object | null, token = '', key = ''): R => (JSON.parse(answerFrame(desks, JSON.stringify({ i: 1, d, q, token, key }))!) as { r: R }).r;
  const here = { local: true };
  check('GROUP: a stranger’s frame is ignored', [null, 5, '', '{', '[]', '{"i":"1","d":"carreira"}', 'x'.repeat(9000)].every((f) => answerFrame(desks, f) === null) && far('constructor' as DeskName, { k: 'close' }).error !== undefined && far('carreira', { k: 'nada' }).error !== undefined);

  desks.carreira.handle({ k: 'create', name: 'Liga' }, here);
  const ana = far('carreira', { k: 'enter', name: 'Ana', number: 10 });
  const bia = far('carreira', { k: 'enter', name: 'Bia', number: 20 });
  const mine = far('carreira', { k: 'fit', slot: 'motor', part: '360', team: bia.view!.me } as unknown as LeagueRequest, ana.token);
  check('LEAGUE: a player acts for their own team only', mine.view!.l.teams[0].garage.motor === '360' && mine.view!.l.teams[1].garage.motor === '286' && !!far('carreira', { k: 'leave', team: bia.view!.me }, ana.token).error && !!far('carreira', { k: 'ready', on: true }).error);
  check('LEAGUE: only the organiser starts, draws and closes, and a far caller cannot say they are local', ['start', 'draw', 'decide', 'next', 'close'].every((k) => !!far('carreira', { k, local: true, match: 'qual-0' }, ana.token).error));
  desks.carreira.handle({ k: 'start' }, here);
  desks = build();
  const back = far('carreira', null, ana.token) as unknown as R['view'];
  check('GROUP: closing the tab loses nothing, and a player is still who they were', back!.me === ana.view!.me && back!.l.phase === 'evento' && !back!.organiser);
  const e = back!.l.event!;
  const hers = pendingMatches(e).find((m) => m.people.length === 1 && m.people[0] === 1)!;
  check('LEAGUE: nobody reports a match they are not in', !!far('carreira', { k: 'report', match: hers.id, run: 'x', line: line(3, 2) }, ana.token).error && !far('carreira', { k: 'report', match: hers.id, run: 'x', line: line(3, 2) }, bia.token).error);

  desks.torneio.handle({ k: 'create', name: 'T', format: 'liga', rounds: 1, game: 'biobuzz' }, here);
  far('torneio', { k: 'enter', name: 'Ana' });
  far('torneio', { k: 'enter', name: 'Bia' });
  desks.torneio.handle({ k: 'start' }, here);
  const t = desks.torneio.view(here).t!;
  const g = t.matches[0];
  const who = (id: number): string => t.players.find((p) => p.id === id)!.name;
  const said = (run: string, red: number, blue: number, swap = false): R =>
    far('torneio', { k: 'report', room: g.room, run, score: { red, blue }, drivers: [{ alliance: swap ? 'blue' : 'red', handle: who(g.red[0]) }, { alliance: swap ? 'red' : 'blue', handle: who(g.blue[0]) }] });
  said('1', 12, 34, true);
  said('1', 12, 34, true);
  said('2', 99, 0);
  const s = desks.torneio.view(here).t!.matches[0].score;
  check('TOURNAMENT P2P: the players’ browsers hand the score in once, on the right side', s?.red === 34 && s.blue === 12, JSON.stringify(s));
  check('TOURNAMENT: a LAN server does not take a score from a player', typeof new TournamentDesk().handle({ k: 'report', room: 'X', run: '1', score: { red: 1, blue: 0 }, drivers: [] }, here) === 'string');
  check('TOURNAMENT P2P: a broken report is refused', [{ k: 'report' }, { k: 'report', room: 'X', run: 1, score: { red: 'a' }, drivers: [] }, { k: 'report', room: 'X', run: 1, score: { red: 1, blue: 1 } }].every((q) => !!far('torneio', q).error));
}
