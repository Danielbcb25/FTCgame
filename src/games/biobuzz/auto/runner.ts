// FIRST: `sim.ts` and `ai/` import each other, and entering that cycle through `ai/` reads
// `BIOBUZZ_BOT` before it exists
import '../sim';
import type { RobotCommand, World } from '../../../types';
import type { BotSeat } from '../../types';
import { SIM_DT } from '../../../config';
import { hyp, wrapAngle } from '../../../math';
import { BB_GOAL_AIM, BB_GOAL_TOL, createBiobuzzGoalDriver, type BbGoal } from '../ai';
import { bbHopperCap } from '../config';
import { bbParkedNow } from '../score';
import { flatten, type AutoStep, type FlatStep } from './program';

/**
 * RUNS A PROGRAMMED AUTO on one robot. A `BotSeat`: the caller asks for one command per tick,
 * puts it in the command map and RECORDS it, so a replay of a programmed match needs no program.
 *
 * It decides WHAT and WHEN (the current step, is it done, has it run out of time); how the robot
 * gets there is the bot driver's (`createBiobuzzGoalDriver`). It is live in AUTO only and returns
 * null in every other phase, which is how the caller knows the sticks are the player's again.
 *
 * EVERY STEP HAS A TIME LIMIT. A real team's op-mode that waits forever on a sensor scores
 * nothing after it; here a step that cannot finish is logged as `tempo` and the next one runs.
 */

export type StepEnd = 'ok' | 'tempo' | 'vazio' | 'interrompido';

export interface StepLog {
  /** index into the source steps */
  line: number;
  kind: AutoStep['k'];
  /** seconds of AUTO elapsed when it started and ended */
  t0: number;
  t1: number;
  end: StepEnd;
}

/** seconds each kind may take before the program moves on */
const LIMIT: Partial<Record<AutoStep['k'], number>> = { drive: 6, turn: 2, collect: 8, shoot: 8, park: 30 };
/** COLLECT gives up this long after there is nothing left it can reach */
const NOTHING_S = 1;

export interface AutoRunner extends BotSeat {
  /** the command for this tick, or null when AUTO is not running */
  auto(world: World): RobotCommand | null;
  readonly log: readonly StepLog[];
  /** the source step being run, or null before the start and after the end */
  readonly line: number | null;
}

const RAD = Math.PI / 180;

export function createAutoRunner(robotId: number, steps: readonly AutoStep[], seed: number): AutoRunner {
  const flat: FlatStep[] = flatten(steps);
  const driver = createBiobuzzGoalDriver(robotId, seed);
  const log: StepLog[] = [];
  let i = -1;
  let ticks = 0; // ticks of AUTO seen
  let startedAt = 0;
  let hopper0 = 0;
  let picked = 0;
  let nothing = 0;
  let intake = false;
  let speed = 1;
  let parkAt = 0;
  let parking = false;
  let line: number | null = null;

  const now = (): number => ticks * SIM_DT;

  const goalOf = (s: FlatStep['step'], mirror: boolean): BbGoal => {
    const base = { speed, intake };
    const turn = (deg: number): number => wrapAngle(deg * RAD + (mirror ? Math.PI : 0));
    switch (s.k) {
      case 'drive':
        return { ...base, kind: 'drive', x: mirror ? -s.x : s.x, y: mirror ? -s.y : s.y, heading: s.deg === null ? null : turn(s.deg) };
      case 'turn':
        return { ...base, kind: 'turn', heading: turn(s.deg) };
      case 'collect':
        return { ...base, kind: 'collect', intake: true };
      case 'shoot':
        return { ...base, kind: 'shoot' };
      case 'park':
        return { ...base, kind: 'park' };
      default:
        return { ...base, kind: 'hold' };
    }
  };

  const close = (end: StepEnd): void => {
    if (line === null || i < 0 || i >= flat.length) return;
    log.push({ line, kind: flat[i].step.k, t0: startedAt, t1: now(), end });
    line = null;
  };

  const auto = (world: World): RobotCommand | null => {
    if (world.match.phase !== 'auto') {
      // the buzzer cut the last step short (once: `close` clears `line`)
      if (ticks > 0) close('interrompido');
      return null;
    }
    const r = world.robots.find((x) => x.id === robotId);
    if (!r) return null;
    const mirror = r.alliance === 'red';
    const left = world.match.phaseTimeLeft;

    const begin = (): void => {
      // instant steps are consumed here, so three of them in a row cost no time at all
      for (;;) {
        i++;
        startedAt = now();
        if (i >= flat.length) {
          line = null;
          // PARK is assessed when AUTO ends, so a program that finished parked goes back if it is
          // pushed out of the area
          const last = flat.length > 0 ? flat[flat.length - 1].step.k : null;
          driver.setGoal({ kind: last === 'park' ? 'park' : 'hold', speed: 1, intake: last === 'park' ? false : intake });
          return;
        }
        const { step, line: at } = flat[i];
        line = at;
        if (step.k === 'speed') speed = step.pct / 100;
        else if (step.k === 'intake') intake = step.on;
        else if (step.k === 'parkAt') parkAt = step.s;
        else {
          hopper0 = r.hopper.length;
          picked = 0;
          nothing = 0;
          driver.setGoal(goalOf(step, mirror));
          return;
        }
        close('ok');
      }
    };

    if (i < 0) begin();
    if (!parking && parkAt > 0 && left <= parkAt) {
      parking = true;
      close('interrompido');
      driver.setGoal({ kind: 'park', speed: 1, intake: false });
    }

    if (!parking && i < flat.length) {
      const s = flat[i].step;
      const spent = now() - startedAt;
      let end: StepEnd | null = null;
      if (s.k === 'drive') {
        const g = goalOf(s, mirror) as Extract<BbGoal, { kind: 'drive' }>;
        const near = hyp(g.x - r.pos.x, g.y - r.pos.y) <= BB_GOAL_TOL + 0.5;
        const square = g.heading === null || Math.abs(wrapAngle(g.heading - r.heading)) <= BB_GOAL_AIM + 0.03;
        if (near && square) end = 'ok';
      } else if (s.k === 'turn') {
        const g = goalOf(s, mirror) as Extract<BbGoal, { kind: 'turn' }>;
        if (Math.abs(wrapAngle(g.heading - r.heading)) <= BB_GOAL_AIM + 0.03) end = 'ok';
      } else if (s.k === 'collect') {
        if (r.hopper.length > hopper0) picked += r.hopper.length - hopper0;
        hopper0 = r.hopper.length;
        nothing = driver.peek() === 'collect:none' ? nothing + SIM_DT : 0;
        if (picked >= s.n || r.hopper.length >= bbHopperCap(r.spec)) end = 'ok';
        else if (nothing >= NOTHING_S) end = 'vazio';
      } else if (s.k === 'shoot') {
        if (r.hopper.length === 0) end = 'ok';
      } else if (s.k === 'wait') {
        if (spent >= s.s) end = 'ok';
      } else if (s.k === 'park') {
        if (bbParkedNow(r) && driver.peek().startsWith('parked')) end = 'ok';
      }
      const limit = LIMIT[s.k];
      if (end === null && limit !== undefined && spent >= limit) end = 'tempo';
      if (end !== null) {
        close(end);
        begin();
      }
    }
    const cmd = driver.step(world);
    ticks++;
    return cmd;
  };

  return {
    auto,
    step: (world) => auto(world) ?? driver.step(world),
    log,
    get line() {
      return line;
    },
  };
}
