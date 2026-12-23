/**
 * CAREER MODE — the season around the matches, played to the end with made-up results. Matches
 * themselves are dsim's and are covered by every other lane; what can break here is a schedule, a
 * bracket, a selection or a save.
 */
import { BB_START_POSES } from '../../src/games/biobuzz/config';
import { bbCoerceSpec } from '../../src/games/biobuzz/robotConfig';
import { bbFootprintGap } from '../../src/games/biobuzz/penalties';
import { BIOBUZZ_SIM } from '../../src/games/biobuzz/sim';
import { DEFAULT_ASSISTS } from '../../src/sim/spawn';
import { nextRandom } from '../../src/math';
import { defaultSettings, practiceSetups } from '../../src/settings';
import type { MatchLine } from '../../src/career/headless';
import { MATCH_TABLE } from '../../src/career/matchTable';
import { careerNames, careerSettings } from '../../src/career/play';
import {
  allianceCount, answerOffer, bracketFor, buyUpgrade, careerSpec, coerceCareer, eligible, enterEvent, EVENTS, leaveEvent, membersOf, newCareer, newSeason,
  pairKey, pickPartner, PLAYER, playerMatch, playerPicks, prepare, qualPoints, ranking, rankPoints, recordMatch, UPGRADES, type Career, type Garage,
} from '../../src/career/model';
import type { Check } from './harness';

const DEFAULT_SETTINGS = defaultSettings();

const line = (red: number, blue: number, tips = 0, swarm = 0): MatchLine => ({
  red: { total: red, foul: 0, swarmPts: swarm, tips, auto: 0 },
  blue: { total: blue, foul: 0, swarmPts: 0, tips: 0, auto: 0 },
});

export function careerChecks(check: Check): void {
  // ── the manual's numbers ──────────────────────────────────────────────────
  // Table 4-3, 28 teams
  const table: [number, number][] = [[1, 16], [2, 15], [3, 14], [4, 14], [12, 10], [13, 10], [14, 10], [25, 6], [26, 5], [27, 5], [28, 4]];
  const got = table.map(([r]) => qualPoints(r, 28));
  check('CAREER: qualification points match Table 4-3', table.every(([, p], i) => got[i] === p), got.join(','));
  check('CAREER: alliances match Table 13-2', [10, 11, 20, 21, 40, 41].map(allianceCount).join() === '2,4,4,6,6,8');
  check('CAREER: RP are WIN 3, TIE 1, SWARM at 16, POLLINATOR at 4 and 7 tips',
    rankPoints(line(50, 40, 7, 16), 'red') === 6 && rankPoints(line(50, 40), 'blue') === 0 && rankPoints(line(40, 40, 3, 15), 'red') === 1 && rankPoints(line(1, 2, 4), 'red') === 1);
  for (const n of [4, 6]) {
    const b = bracketFor(n);
    // double elimination: every alliance but the winner loses twice, and a final can be decided in one
    check(`CAREER: the ${n}-alliance bracket has ${2 * n - 2} matches before a second final`, b.length === 2 * n - 2, String(b.length));
  }
  const tiers = ['easy', 'medium', 'hard'] as const;
  check('CAREER: every pair of driver levels has matches dsim played', tiers.every((a) => tiers.every((b) => (MATCH_TABLE[pairKey(a, b)]?.length ?? 0) >= 6)));

  // ── every robot the garage can build ──────────────────────────────────────
  const garages: Garage[] = [];
  const walk = (i: number, g: Garage): void => {
    if (i === UPGRADES.length) garages.push({ ...g });
    else UPGRADES[i].levels.forEach((_, l) => walk(i + 1, { ...g, [UPGRADES[i].key]: l }));
  };
  walk(0, { motor: 0, drive: 0, launcher: 0, intake: 0, lift: 0 });
  const specs = garages.map((garage) => careerSpec({ team: { name: 'A', number: 1 }, garage }));
  const drift = specs.filter((s) => JSON.stringify(bbCoerceSpec(s)) !== JSON.stringify(s)).length;
  check(`CAREER: all ${specs.length} garage robots are what dsim's coercer accepts, unchanged`, drift === 0, String(drift));
  check('CAREER: ...and all of them are different robots', new Set(specs.map((s) => JSON.stringify(s))).size === specs.length);

  // ── the line-up ───────────────────────────────────────────────────────────
  for (const alliance of ['blue', 'red'] as const) {
    for (let startIndex = 0; startIndex < BB_START_POSES.length; startIndex++) {
      const s = { ...DEFAULT_SETTINGS, game: 'biobuzz' as const, mode: 'match' as const, alliance, startIndex, startPose: null, spec: specs[0],
        practiceSeats: { biobuzz: [0, 1, 2].map(() => ({ kind: 'ai' as const, tier: 'medium' })) } };
      const w = BIOBUZZ_SIM.createWorld('match', 5, [{ id: 0, alliance, spec: s.spec, assists: DEFAULT_ASSISTS, startIndex }, ...practiceSetups(s, 'biobuzz', 5).setups]);
      let gap = Infinity;
      w.robots.forEach((a, i) => w.robots.slice(i + 1).forEach((b) => (gap = Math.min(gap, bbFootprintGap(a, b)))));
      check(`CAREER: nobody starts inside anybody (${alliance}, start ${startIndex})`, w.robots.length === 4 && gap > 0, `${w.robots.length} robots, gap ${gap.toFixed(1)}`);
      // ...and a custom pose picks the partner's side by where it is, not by the anchor it replaced
      const p = BB_START_POSES[startIndex];
      const custom = practiceSetups({ ...s, startIndex: 0, startPose: { x: p.pos.x, y: p.pos.y, headingDeg: 0 } }, 'biobuzz', 5).setups[0];
      check(`CAREER: a custom pose at start ${startIndex} sends the partner to the other side (${alliance})`, custom.startIndex === (p.pos.y < 0 ? 0 : 1), String(custom.startIndex));
    }
  }

  // ── whole seasons ─────────────────────────────────────────────────────────
  const problems: string[] = [];
  const seen = new Set<string>();
  const season = (seed: number, skill: number): Career => {
    let rng = seed;
    const roll = (): number => {
      const n = nextRandom(rng);
      rng = n.state;
      return n.value;
    };
    const bug = (what: string): void => void problems.push(`seed ${seed}: ${what}`);
    let c = newCareer('Teste', 12345, seed);
    for (let guard = 0; guard < 400 && !(c.next === null && !c.event); guard++) {
      if (JSON.stringify(coerceCareer(JSON.parse(JSON.stringify(c)))) !== JSON.stringify(c)) bug('a save does not come back whole');
      const e = c.event;
      if (!e) {
        c = buyUpgrade(prepare(c, 'sponsor'), UPGRADES[Math.floor(roll() * UPGRADES.length)].key);
        if (c.money < 0) bug('negative money');
        c = enterEvent(c);
        const def = EVENTS[c.event!.def];
        const n = new Array(def.teams).fill(0);
        for (const m of c.event!.quals) for (const t of [...m.red, ...m.blue]) n[t]++;
        if (n.some((x) => x !== def.rounds)) bug('uneven schedule');
        continue;
      }
      if (e.phase === 'done') {
        const adv = e.advance.filter((r) => r.advanced).length;
        if (adv !== EVENTS[e.def].spots) bug(`${adv} advanced`);
        if (new Set(e.placing).size !== 4) bug(`placing ${e.placing}`);
        if (e.quals.some((m) => !m.line) || e.bracket.some((m) => m.winner === null)) bug('an unplayed match');
        const members = e.selection!.leads.flatMap((_, i) => membersOf(e, i));
        if (new Set(members).size !== 2 * allianceCount(e.teams.length)) bug(`alliances ${members}`);
        const losses = e.selection!.leads.map((_, i) => e.bracket.filter((m) => m.winner !== i && (m.redA === i || m.blueA === i)).length);
        if (losses.some((l, i) => (i === e.placing[0] ? l > 1 : l !== 2))) bug(`losses ${losses} winner ${e.placing[0]}`);
        seen.add(`${EVENTS[e.def].name}:${e.bracket.length}`);
        c = leaveEvent(c);
        continue;
      }
      if (e.phase === 'selection') {
        if (playerPicks(e)) {
          seen.add('picked');
          c = pickPartner(c, eligible(e)[0].team);
        } else if (e.selection!.offer !== null) {
          const yes = roll() < 0.7;
          seen.add(yes ? 'accepted' : 'declined');
          c = answerOffer(c, yes);
        } else {
          bug('selection is waiting for nobody');
          break;
        }
        continue;
      }
      const m = playerMatch(c);
      if (!m) {
        bug(`nothing to do in ${e.phase}`);
        break;
      }
      if (m.partner.id === PLAYER || m.opponents.some((t) => t.id === PLAYER || t.id === m.partner.id)) bug('a team is seated twice');
      if (Object.keys(careerNames(m)).length !== 3 || careerSettings(DEFAULT_SETTINGS, c, m, 0).alliance !== m.alliance) bug('line-up');
      const tie = roll() < 0.1;
      if (tie && m.kind === 'playoff') seen.add('tie');
      const win = tie ? 0 : roll() < skill ? 30 : -30;
      c = recordMatch(c, m.alliance === 'red' ? line(300 + win, 300, 5, 16) : line(300, 300 + win));
    }
    if (c.event || c.next !== null) bug('the season never ended');
    return c;
  };
  for (let s = 1; s <= 60; s++) season(s * 7919, s % 3 === 0 ? 1 : s % 3 === 1 ? 0.5 : 0);
  check('CAREER: 60 seasons play to the end with whole schedules, alliances, brackets and saves', problems.length === 0, problems.slice(0, 4).join(' | '));
  check('CAREER: ...through the Championship, picking, accepting, declining and replaying ties',
    ['picked', 'accepted', 'declined', 'tie'].every((k) => seen.has(k)) && [...seen].some((k) => k.startsWith('FIRST')), [...seen].join(' '));
  check('CAREER: the same seed is the same season', JSON.stringify(season(42, 0.6)) === JSON.stringify(season(42, 0.6)));
  const next = newSeason(season(42, 0.6));
  check('CAREER: a finished season opens the next one', next.season === 2 && next.next === 0 && enterEvent(next).event !== null);
  const c = newCareer('x', 1, 1);
  check('CAREER: a broken save is refused, not opened', [null, {}, { ...c, v: 2 }, { ...c, money: 'x' }, { ...c, garage: { ...c.garage, motor: 9 } }, { ...c, event: { def: 0 } }, { ...c, next: 7 }].every((x) => coerceCareer(x) === null));
  const e = enterEvent(c);
  check('CAREER: ...nor one whose event lost a part', coerceCareer({ ...e, event: { ...e.event!, phase: 'playoffs' } }) === null && coerceCareer({ ...e, event: { ...e.event!, teams: e.event!.teams.map(() => null) } }) === null);
  check('CAREER: ranking is a permutation', new Set(ranking(e.event!).map((r) => r.team)).size === e.event!.teams.length);
}
