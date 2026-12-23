import type { Physics } from '../games/types';
import type { Alliance, RobotCommand, World } from '../types';
import { SIM_DT } from '../config';
import { startMatch } from '../sim/match';
import { newSettleClock, settleStep } from '../sim/settle';
import type { RobotSetup } from '../sim/spawn';
import { BIOBUZZ_SIM } from '../games/biobuzz/sim';
import { bbScoreWorld } from '../games/biobuzz/score';
import type { AutoStep } from '../games/biobuzz/auto/program';
import { createAutoRunner, type AutoRunner } from '../games/biobuzz/auto/runner';

/**
 * A WHOLE BIOBUZZ MATCH, PLAYED BY DSIM WITH NOBODY AT THE STICKS.
 *
 * There is no second model of a match anywhere in career mode. The match the player drives, the
 * match they ask to have simulated, and the matches between other teams (`matchTable.ts`, baked
 * by `scripts/careertable.ts` through this file) are all the same `BIOBUZZ_SIM.step`, the same AI
 * drivers and the same Table 10-2.
 */

/** what a career event needs to know about one alliance's match */
export interface AllianceLine {
  /** the final score, opponent's fouls included */
  total: number;
  /** points received from the opponent's fouls */
  foul: number;
  /** LEAVE + PARK points, what SWARM counts */
  swarmPts: number;
  tips: number;
  /** score on the board when TELEOP began */
  auto: number;
}

export type MatchLine = Record<Alliance, AllianceLine>;

/** read a finished world. `auto` is recorded by whoever stepped it (`autoTotals`). */
export function matchLineOf(world: World, auto: Record<Alliance, number>): MatchLine {
  const sc = bbScoreWorld(world);
  const line = (a: Alliance): AllianceLine => ({
    total: world.match.scores[a].total,
    foul: sc[a].foul,
    swarmPts: sc[a].leave + sc[a].parkAuto + sc[a].parkTele,
    tips: sc[a].tips,
    auto: auto[a],
  });
  return { red: line('red'), blue: line('blue') };
}

/** both alliances' points without fouls, for the AUTO tiebreaker */
export function autoTotals(world: World): Record<Alliance, number> {
  const sc = bbScoreWorld(world);
  return { red: sc.red.total, blue: sc.blue.total };
}

export interface HeadlessSeat {
  setup: RobotSetup;
  tier: string;
  /** a programmed AUTO; the AI driver takes over in TELEOP */
  auto?: readonly AutoStep[];
}

export interface HeadlessMatch {
  advance(ticks: number): boolean;
  readonly progress: number;
  result(): MatchLine;
}

/** 30 + 8 + 120 seconds, and a typical settle */
const EXPECTED_TICKS = 161 * 60;

export function createHeadlessMatch(seats: readonly HeadlessSeat[], seed: number, physics: Physics): HeadlessMatch {
  const world = BIOBUZZ_SIM.createWorld('match', seed, seats.map((s) => s.setup), undefined, physics);
  startMatch(world);
  const bots = seats.map((s) => BIOBUZZ_SIM.bot!.create(world, s.setup.id, s.tier, (seed ^ ((s.setup.id + 1) * 0x9e3779b1)) >>> 0));
  const autos: (AutoRunner | null)[] = seats.map((s) => (s.auto ? createAutoRunner(s.setup.id, s.auto, seed) : null));
  const settle = newSettleClock();
  let auto: Record<Alliance, number> | null = null;
  let ticks = 0;
  let done = false;
  return {
    get progress() {
      return done ? 1 : Math.min(0.99, ticks / EXPECTED_TICKS);
    },
    advance(n: number): boolean {
      for (let k = 0; k < n && !done; k++) {
        const cmds = new Map<number, RobotCommand>();
        seats.forEach((s, i) => cmds.set(s.setup.id, autos[i]?.auto(world) ?? bots[i].step(world)));
        BIOBUZZ_SIM.step(world, SIM_DT, cmds);
        world.events.length = 0;
        ticks++;
        if (!auto && world.match.phase === 'teleop') auto = autoTotals(world);
        if (world.match.phase === 'post') done = settleStep(settle, world, BIOBUZZ_SIM.settled);
      }
      return done;
    },
    result: () => matchLineOf(world, auto ?? { red: 0, blue: 0 }),
  };
}
