import type { Physics } from '../../types';
import type { Alliance, AssistConfig, RobotCommand, RobotSpec, StartPose, Vec2, World } from '../../../types';
import { SIM_DT } from '../../../config';
import { startMatch } from '../../../sim/match';
import type { RobotSetup } from '../../../sim/spawn';
import { bbScoreWorld } from '../score';
import { BIOBUZZ_SIM } from '../sim';
import type { AutoStep } from './program';
import { createAutoRunner, type StepLog } from './runner';

/**
 * A PROGRAMMED AUTO, PLAYED HEADLESS — the real field, the real rules, one robot, 30 seconds.
 *
 * Runs in slices (`advance`) so the editor can keep painting while it works. It keeps stepping
 * into the transition for a few seconds: a HIVE still swinging at the buzzer completes its TIP
 * there, exactly as in a match (§10.5 A), and those points belong to the AUTO that earned them.
 */

export interface AutoSimInput {
  steps: readonly AutoStep[];
  spec: RobotSpec;
  assists: AssistConfig;
  alliance: Alliance;
  startIndex: number;
  startPose?: StartPose | null;
  seed: number;
  physics: Physics;
}

export interface AutoSimResult {
  /** where the robot went and faced, one point every `PATH_S` seconds, WORLD frame */
  path: (Vec2 & { h: number })[];
  log: StepLog[];
  leave: number;
  park: number;
  tips: number;
  tipPts: number;
  /** elements waiting in the up CELL: worth nothing yet, but the next TIP needs that many fewer */
  inCell: number;
  /** points the OPPONENT was given by this robot's fouls */
  foulPts: number;
  /** foul and warning lines, as the match would show them */
  calls: string[];
  total: number;
  /** elements still aboard when TELEOP starts */
  hopper: number;
}

export interface AutoSim {
  /** step up to `ticks`; true once finished */
  advance(ticks: number): boolean;
  /** 0..1 */
  readonly progress: number;
  readonly world: World;
  result(): AutoSimResult;
}

/** seconds between two points of `AutoSimResult.path` */
export const PATH_S = 0.1;
const SETTLE_TICKS = 5 * 60;
const AUTO_TICKS = 30 * 60;

export function createAutoSim(input: AutoSimInput): AutoSim {
  const setup: RobotSetup = {
    id: 0,
    alliance: input.alliance,
    spec: input.spec,
    assists: input.assists,
    startIndex: input.startIndex,
    startPose: input.startPose ?? undefined,
  };
  const world = BIOBUZZ_SIM.createWorld('match', input.seed, [setup], undefined, input.physics);
  startMatch(world);
  const runner = createAutoRunner(0, input.steps, input.seed);
  const path: AutoSimResult['path'] = [];
  const calls: string[] = [];
  let after = 0;
  let ticks = 0;
  let done = false;

  const tick = (): void => {
    const cmds = new Map<number, RobotCommand>();
    const c = runner.auto(world);
    if (c) cmds.set(0, c);
    BIOBUZZ_SIM.step(world, SIM_DT, cmds);
    ticks++;
    // the step appends; the controller is who drains it in a match
    for (const e of world.events) if (/\bG\d{3}\b/.test(e)) calls.push(e);
    world.events.length = 0;
    const r = world.robots[0];
    if (world.match.phase === 'auto') {
      if (ticks % 6 === 1) path.push({ x: r.pos.x, y: r.pos.y, h: r.heading });
    } else if (++after >= SETTLE_TICKS || world.match.phase !== 'transition') done = true;
  };

  return {
    world,
    get progress() {
      return Math.min(1, ticks / (AUTO_TICKS + SETTLE_TICKS));
    },
    advance(n: number): boolean {
      for (let k = 0; k < n && !done; k++) tick();
      if (done) runner.auto(world); // closes the step the buzzer interrupted
      return done;
    },
    result(): AutoSimResult {
      const all = bbScoreWorld(world);
      const s = all[input.alliance];
      const opp = all[input.alliance === 'red' ? 'blue' : 'red'];
      return {
        path,
        log: [...runner.log],
        leave: s.leave,
        park: s.parkAuto,
        tips: s.tips,
        tipPts: s.tipPts,
        inCell: s.cellCount,
        foulPts: opp.foul,
        calls,
        total: s.leave + s.parkAuto + s.tipPts,
        hopper: world.robots[0].hopper.length,
      };
    },
  };
}
