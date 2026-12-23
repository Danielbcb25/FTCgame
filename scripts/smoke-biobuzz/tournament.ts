/**
 * LAN TOURNAMENTS — the bracket (`src/tournament/model.ts`) and the server that keeps it
 * (`server/tournament.ts`). What has to hold: every format ends with a champion for any number of
 * players, a result can be taken back, and only the right person can change anything.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanTournament, isLocalCaller, lanUrls, roomOf } from '../../server/tournament';
import { act, cleanName, coerceTournament, matchTitle, newTournament, nextFor, playable, standings, T_MAX_PLAYERS, T_MIN, type TAction, type TEnv, type TFormat, type Tournament } from '../../src/tournament/model';
import type { Check } from './harness';

function env(seed: number): TEnv {
  let s = seed;
  let n = 0;
  return { random: () => ((s = (s * 48271) % 2147483647) - 1) / 2147483646, code: () => `R${n++}` };
}
const must = (t: Tournament, a: TAction, e: TEnv): Tournament => {
  const r = act(t, a, e);
  if (typeof r === 'string') throw new Error(`${JSON.stringify(a)}: ${r}`);
  return r;
};
function open(format: TFormat, players: number, e: TEnv, rounds = 3): Tournament {
  let t = newTournament('Teste', format, rounds, 'biobuzz');
  for (let i = 1; i <= players; i++) t = must(t, { k: 'enter', name: `P${i}` }, e);
  return t;
}

export function tournamentChecks(check: Check): void {
  for (const format of ['liga', 'mata', 'ftc'] as const) {
    const bad: string[] = [];
    for (let n = T_MIN[format]; n <= T_MAX_PLAYERS; n++) {
      for (let seed = 1; seed <= 4; seed++) {
        const e = env(seed * 7919 + n);
        const bug = (s: string): void => void bad.push(`${n} players, seed ${seed}: ${s}`);
        let t = must(open(format, n, e), { k: 'start' }, e);
        const first = t.matches.length;
        if (format === 'liga') {
          const pairs = new Set(t.matches.map((m) => [m.red[0], m.blue[0]].sort((a, b) => a - b).join('-')));
          if (first !== (n * (n - 1)) / 2 || pairs.size !== first) bug(`${first} matches, ${pairs.size} pairs`);
          for (const r of new Set(t.matches.map((m) => m.round))) {
            const ids = t.matches.filter((m) => m.round === r).flatMap((m) => [...m.red, ...m.blue]);
            if (new Set(ids).size !== ids.length) bug(`twice in round ${r}`);
          }
        }
        if (format === 'mata' && first !== n - 1) bug(`${first} matches`);
        if (format === 'ftc') {
          const count = t.players.map((p) => t.matches.filter((m) => m.red.includes(p.id) || m.blue.includes(p.id)).length);
          if (Math.min(...count) < 3 || Math.max(...count) > 4) bug(`plays ${count}`);
          if (t.matches.some((m) => new Set([...m.red, ...m.blue]).size !== 4)) bug('a match without four different players');
        }
        let ties = 0;
        for (let k = 0; t.phase !== 'fim' && k < 400; k++) {
          const m = t.matches.find(playable);
          if (!m) {
            bug('stuck');
            break;
          }
          const tie = e.random() < 0.2;
          if (tie && m.knockout) ties++;
          const red = Math.floor(e.random() * 100);
          t = must(t, { k: 'score', match: m.id, red, blue: tie ? red : red + 1 + Math.floor(e.random() * 9) - (e.random() < 0.5 ? 12 : 0) < 0 ? red + 3 : red + 1 }, e);
        }
        if (t.phase !== 'fim' || t.champions.length !== (format === 'ftc' ? 2 : 1)) bug(`ended ${t.phase} with ${t.champions}`);
        if (JSON.stringify(coerceTournament(JSON.parse(JSON.stringify(t)))) !== JSON.stringify(t)) bug('does not survive being saved');
        if (new Set(t.matches.map((m) => m.room)).size !== t.matches.length) bug('two matches share a room');
      }
    }
    check(`TOURNAMENT: “${format}” ends with a champion for ${T_MIN[format]} to ${T_MAX_PLAYERS} players`, bad.length === 0, bad.slice(0, 5).join(' · '));
  }

  {
    const e = env(5);
    const t0 = open('liga', 2, e);
    const no = (t: Tournament, a: TAction): boolean => typeof act(t, a, e) === 'string';
    check('TOURNAMENT: the same name, an empty one and a 17th player are refused', no(t0, { k: 'enter', name: ' p1 ' }) && no(t0, { k: 'enter', name: '  ' }) && no(open('liga', T_MAX_PLAYERS, e), { k: 'enter', name: 'X' }));
    check('TOURNAMENT: it does not start short of players', no(open('ftc', 3, e), { k: 'start' }) && no(open('mata', 1, e), { k: 'start' }));
    const t = must(t0, { k: 'start' }, e);
    check('TOURNAMENT: nobody enters, leaves or restarts once it started', no(t, { k: 'enter', name: 'Z' }) && no(t, { k: 'leave', player: 1 }) && no(t, { k: 'start' }));
    check('TOURNAMENT: a score that is not one is refused', [-1, 1.5, NaN, 10000].every((v) => no(t, { k: 'score', match: 0, red: v, blue: 0 })) && no(t, { k: 'score', match: 9, red: 1, blue: 0 }));
    check('TOURNAMENT: a name is one plain line', cleanName(' a\u202eb\n\tc ') === 'abc' && cleanName(7) === '' && cleanName('x'.repeat(99)).length === 24, cleanName(' a\u202eb\n\tc '));
    check('TOURNAMENT: junk is not a tournament', [null, 1, {}, { v: 1 }, { ...t, matches: [{}] }, { ...t, players: [{ id: 1, name: '' }] }].every((x) => coerceTournament(x) === null));
  }
  {
    // win 2, tie 1, then the alliance's own points
    const e = env(9);
    let t = must(open('liga', 3, e), { k: 'start' }, e);
    const at = (a: number, b: number): number => t.matches.findIndex((m) => m.red.concat(m.blue).includes(a) && m.red.concat(m.blue).includes(b));
    const play = (a: number, b: number, sa: number, sb: number): void => {
      const i = at(a, b);
      const red = t.matches[i].red[0] === a;
      t = must(t, { k: 'score', match: i, red: red ? sa : sb, blue: red ? sb : sa }, e);
    };
    play(1, 2, 10, 5);
    play(2, 3, 90, 5);
    play(3, 1, 20, 10);
    const s = standings(t);
    check('TOURNAMENT: equal on wins, the higher scorer is ahead', s.map((r) => r.player).join() === '2,3,1' && t.champions[0] === 2, JSON.stringify(s));
  }
  {
    const e = env(3);
    let t = must(open('mata', 4, e), { k: 'start' }, e);
    t = must(t, { k: 'score', match: 0, red: 5, blue: 5 }, e);
    check('TOURNAMENT: a knockout tie is played again', playable(t.matches[0]) && t.matches[0].ties === 1 && t.matches[2].red.length === 0);
    t = must(t, { k: 'score', match: 0, red: 9, blue: 5 }, e);
    t = must(t, { k: 'score', match: 1, red: 1, blue: 5 }, e);
    const [a, b] = [t.matches[0].red[0], t.matches[1].blue[0]];
    check('TOURNAMENT: the winners meet in the final', matchTitle(t, t.matches[2]) === 'Final' && nextFor(t, a)?.id === 2 && nextFor(t, b)?.id === 2 && nextFor(t, t.matches[0].blue[0]) === null);
    const fixed = must(t, { k: 'score', match: 0, red: 1, blue: 5 }, e);
    check('TOURNAMENT: correcting a result changes who goes through', fixed.matches[2].red[0] === t.matches[0].blue[0]);
    t = must(t, { k: 'score', match: 2, red: 1, blue: 2 }, e);
    check('TOURNAMENT: a result the next match was played on cannot be taken back first', t.champions[0] === b && typeof act(t, { k: 'undo', match: 0 }, e) === 'string');
    t = must(t, { k: 'undo', match: 2 }, e);
    t = must(t, { k: 'undo', match: 0 }, e);
    check('TOURNAMENT: taken back from the end, the bracket reopens', t.phase === 'jogando' && t.champions.length === 0 && t.matches[2].red.length === 0 && t.matches[2].blue[0] === b);
  }

  // ── the server ────────────────────────────────────────────────────────────
  const dir = mkdtempSync(join(tmpdir(), 'dsim-torneio-'));
  try {
    const file = join(dir, 't.json');
    const e = env(11);
    const lan = new LanTournament(file, e);
    const out = { local: false };
    const got = lan.handle({ k: 'create', name: 'Copa', format: 'mata', rounds: 3, game: 'biobuzz' }, out);
    const key = typeof got === 'string' ? '' : got.key!;
    const boss = { key, local: false };
    check('TOURNAMENT server: creating one gives the organiser key, and nobody else may replace it', key.length === 24 && typeof lan.handle({ k: 'create', name: 'X', format: 'liga', rounds: 1, game: 'biobuzz' }, out) === 'string');
    const enter = (name: string): string => {
      const r = lan.handle({ k: 'enter', name }, out);
      return typeof r === 'string' ? '' : r.token!;
    };
    const ana = enter('Ana');
    const bia = enter('Bia');
    check('TOURNAMENT server: a device enters once', ana !== '' && bia !== '' && typeof lan.handle({ k: 'enter', name: 'Ana 2' }, { token: ana, local: false }) === 'string');
    check('TOURNAMENT server: a stranger cannot start, score, close, sign others up or remove them', (
      [{ k: 'start' }, { k: 'score', match: 0, red: 1, blue: 0 }, { k: 'undo', match: 0 }, { k: 'close' }, { k: 'enter', name: 'Caio', guest: true }, { k: 'leave', player: 2 }] as const
    ).every((r) => typeof lan.handle(r, { token: ana, local: false }) === 'string'));
    check('TOURNAMENT server: the view says who you are, and leaks neither key nor tokens', lan.view({ token: bia, local: false }).me === 2 && !lan.view(out).organiser && lan.view(boss).organiser && lan.view({ local: true }).organiser && !JSON.stringify(lan.view(boss)).includes(key) && !JSON.stringify(lan.view(boss)).includes(ana));
    const started = lan.handle({ k: 'start' }, boss);
    const m = lan.view(out).t!.matches[0];
    const nameOf = (id: number): string => (id === 1 ? 'Ana' : 'Bia');
    const seat = (swap: boolean) => [
      { alliance: swap ? ('blue' as const) : ('red' as const), handle: nameOf(m.red[0]) },
      { alliance: swap ? ('red' as const) : ('blue' as const), handle: nameOf(m.blue[0]) },
    ];
    check('TOURNAMENT server: another room, or strangers in this one, are not a result', typeof started !== 'string' && !lan.report('OUTRA', { red: 1, blue: 0 }, seat(false)) && !lan.report(m.room, { red: 1, blue: 0 }, [{ alliance: 'red', handle: 'Zé' }]));
    check('TOURNAMENT server: a tie leaves the match open', lan.report(m.room.toLowerCase(), { red: 7, blue: 7 }, seat(false)) && lan.view(out).t!.matches[0].score === null);
    check('TOURNAMENT server: drivers in each other’s seats get their own points', lan.report(m.room, { red: 30, blue: 80 }, seat(true)) && lan.view(out).t!.matches[0].score!.red === 80 && lan.view(out).t!.champions[0] === m.red[0]);
    check('TOURNAMENT server: a rematch does not change the result', !lan.report(m.room, { red: 0, blue: 99 }, seat(false)) && lan.view(out).t!.matches[0].score!.red === 80);
    const again = new LanTournament(file, e);
    check('TOURNAMENT server: a restart keeps the tournament, its organiser and its players', JSON.stringify(again.view({ key, token: ana, local: false })) === JSON.stringify(lan.view({ key, token: ana, local: false })));
    again.handle({ k: 'close' }, boss);
    check('TOURNAMENT server: closing it is for good', new LanTournament(file, e).view(boss).t === null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  check('TOURNAMENT server: a room is listed under the code the bracket has', roomOf({ code: 'ab12cd', players: 1, capacity: 4, game: 'biobuzz', joinable: true, state: 'lobby' }, null).code === 'AB12CD');
  const net = (address: string, mac: string, internal = false) => [{ address, mac, internal, family: 'IPv4' }];
  const urls = lanUrls('1', { a: net('192.168.56.1', '0a:00:27:00:00:0b'), b: net('26.1.2.3', '02:50:11:11:11:11'), c: net('192.168.0.10', 'a0:b1:c2:d3:e4:f5'), d: net('127.0.0.1', '00:00:00:00:00:00', true) } as unknown as Parameters<typeof lanUrls>[1]);
  check('TOURNAMENT server: the address to hand out is the real network, not a virtual adapter', urls.join() === 'http://192.168.0.10:1,http://26.1.2.3:1,http://192.168.56.1:1', urls.join());
  const from = (remoteAddress: string, origin?: string) => isLocalCaller({ headers: { host: 'localhost:8787', ...(origin ? { origin } : {}) }, socket: { remoteAddress } } as Parameters<typeof isLocalCaller>[0]);
  check('TOURNAMENT server: only this computer’s own page is the organiser without a key', from('::1') && from('::ffff:127.0.0.1', 'http://localhost:8787') && !from('192.168.0.9') && !from('127.0.0.1', 'https://example.com'));
}
