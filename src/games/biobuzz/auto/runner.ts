import type { RobotCommand, World } from '../../../types';
import type { BotSeat } from '../../types';
import { SIM_DT } from '../../../config';
import { wrapAngle } from '../../../math';
import { localizeCommand } from '../../../net/protocol';
import { bbHopperCap } from '../config';
import { bbRampSwingProgress } from '../robot';
import { robotCan } from './hardware';
import { driveMove, shootMove, still, tankLead, turnMove, type Move } from './moves';
import { flatten, type AutoStep, type FlatStep } from './program';

/**
 * RUNS A PROGRAMMED AUTO on one robot. A `BotSeat`: the caller asks for one command per tick,
 * puts it in the command map and RECORDS it, so a replay of a programmed match needs no program.
 *
 * THE ROBOT DOES THE STEPS AND NOTHING ELSE. No looking for elements, no driving round things, no
 * walking to a better place to shoot from, no going back to PARK. Every command carries `noAssist`,
 * so the player's own auto intake and aim gate are off too, until TELEOP.
 *
 * NO STEP WAITS FOREVER. A real team's op-mode that waits on something that never comes scores
 * nothing after it; here a step that has stopped getting anywhere is logged as `tempo` and the next
 * one runs. A slow step that is still moving is left alone.
 */

export type StepEnd = 'ok' | 'tempo' | 'vazio' | 'ausente' | 'interrompido';

export interface StepLog {
  /** index into the source steps */
  line: number;
  kind: AutoStep['k'];
  /** seconds of AUTO elapsed when it started and ended */
  t0: number;
  t1: number;
  end: StepEnd;
}

/** a move that has not got closer for this long is stuck */
const STUCK_S = 1.5;
/** longest a mechanism step may take */
const LIMIT_S = 4;
/** a flower that has given nothing for this long is not going to */
const NOTHING_S = 1.5;
/** a button is held this long: longer than any debounce, shorter than a second press */
const PRESS_S = 0.1;

export interface AutoRunner extends BotSeat {
  /** the command for this tick, or null when AUTO is not running */
  auto(world: World): RobotCommand | null;
  readonly log: readonly StepLog[];
  /** the source step being run, or null before the start and after the end */
  readonly line: number | null;
}

const RAD = Math.PI / 180;

export function createAutoRunner(robotId: number, steps: readonly AutoStep[]): AutoRunner {
  const flat: FlatStep[] = flatten(steps);
  const log: StepLog[] = [];
  let i = -1;
  let ticks = 0; // ticks of AUTO seen
  let startedAt = 0;
  /** hopper and human-player stock when the step began */
  let hopper0 = 0;
  let stock0 = 0;
  let best = Infinity;
  let bestAt = 0;
  let lead: 1 | -1 = 1;
  let intake = false;
  let speed = 1;
  let line: number | null = null;

  const now = (): number => ticks * SIM_DT;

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
    // the program is written for blue; red runs it rotated 180°
    const side = r.alliance === 'red' ? -1 : 1;
    const heading = (deg: number): number => wrapAngle(deg * RAD + (side < 0 ? Math.PI : 0));
    const stock = (): number => world.biobuzz?.nectarStock[r.alliance] ?? 0;

    const begin = (): void => {
      // instant steps are consumed here, so three of them in a row cost no time at all
      for (;;) {
        i++;
        startedAt = now();
        if (i >= flat.length) {
          line = null;
          return;
        }
        const { step, line: at } = flat[i];
        line = at;
        if (!robotCan(r.spec, step)) {
          close('ausente');
          continue;
        }
        if (step.k === 'speed') speed = step.pct / 100;
        else if (step.k === 'intake') intake = step.on;
        else {
          hopper0 = r.hopper.length;
          stock0 = step.k === 'human' ? stock() : 0;
          best = Infinity;
          bestAt = startedAt;
          if (step.k === 'drive') lead = tankLead(r, { x: step.x * side, y: step.y * side });
          return;
        }
        close('ok');
      }
    };

    /** one tick of a step: what to press, and whether that was the end of it */
    const run = (s: FlatStep['step']): { cmd: RobotCommand; end: StepEnd | null } => {
      const spent = now() - startedAt;
      const pressed = (b: Partial<RobotCommand>, ok: boolean, no: StepEnd): { cmd: RobotCommand; end: StepEnd | null } => ({
        cmd: { ...still(), ...(spent < PRESS_S ? b : {}) },
        end: spent < PRESS_S * 2 ? null : ok ? 'ok' : no,
      });
      const move = (m: Move): { cmd: RobotCommand; end: StepEnd | null } => {
        if (m.left < best - 0.3) {
          best = m.left;
          bestAt = now();
        }
        return { cmd: m.cmd, end: m.done ? 'ok' : now() - bestAt >= STUCK_S ? 'tempo' : null };
      };
      const left = r.hopper.length;
      switch (s.k) {
        case 'drive':
          return move(driveMove(r, { x: s.x * side, y: s.y * side }, s.deg === null ? null : heading(s.deg), speed, lead));
        case 'turn':
          return move(turnMove(r, heading(s.deg), speed));
        case 'wait':
          return { cmd: still(), end: spent >= s.s ? 'ok' : null };
        case 'shoot':
          return { cmd: shootMove(world, r), end: left === 0 ? (hopper0 === 0 ? 'vazio' : 'ok') : spent >= LIMIT_S ? 'tempo' : null };
        case 'pass':
          return { cmd: { ...still(), bbPass: true }, end: left === 0 ? (hopper0 === 0 ? 'vazio' : 'ok') : spent >= LIMIT_S ? 'tempo' : null };
        case 'flower': {
          const got = left - hopper0;
          if (got > best || best === Infinity) {
            best = got;
            bestAt = now();
          }
          const end = got >= s.n || left >= bbHopperCap(r.spec) ? 'ok' : now() - bestAt >= NOTHING_S ? (got > 0 ? 'tempo' : 'vazio') : null;
          return { cmd: { ...still(), intake: true }, end };
        }
        case 'ramp': {
          const there = (r.bbRampOut ?? false) === s.out && bbRampSwingProgress(r, world.time) === null;
          // the swing takes longer than the press, and a ramp that meets something folds back
          const p = pressed(there && spent === 0 ? {} : { bbRamp: true }, there, 'tempo');
          return there && spent === 0 ? { cmd: still(), end: 'ok' } : { cmd: p.cmd, end: p.end === 'tempo' && spent < 1 ? null : p.end };
        }
        case 'wheels':
          return (r.butterflyTank ?? false) === s.tank && spent === 0 ? { cmd: still(), end: 'ok' } : pressed({ driveMode: true }, (r.butterflyTank ?? false) === s.tank, 'tempo');
        case 'place':
          return pressed(s.nectar ? { bbPlaceNectar: true } : { bbPlace: true }, left < hopper0, 'vazio');
        case 'human':
          return pressed({ bbNectar: true }, stock() < stock0, 'vazio');
        case 'speed':
        case 'intake':
          return { cmd: still(), end: 'ok' }; // consumed by `begin`
      }
    };

    if (i < 0) begin();
    let cmd = still();
    // a step that is over hands the tick to the next one
    for (let n = 0; i < flat.length && n < 8; n++) {
      const got = run(flat[i].step);
      cmd = got.cmd;
      if (got.end === null) break;
      close(got.end);
      cmd = still();
      begin();
    }
    ticks++;
    // the wire's own rounding, so the step, the server and the replay all run the same numbers
    return localizeCommand({ ...cmd, intake: cmd.intake || intake, noAssist: true });
  };

  return {
    auto,
    step: (world) => auto(world) ?? still(),
    log,
    get line() {
      return line;
    },
  };
}
