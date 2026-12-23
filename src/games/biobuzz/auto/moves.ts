import type { RobotCommand, RobotState, Vec2, World } from '../../../types';
import { clamp, dcos, dsin, datan2, hyp, rot, wrapAngle } from '../../../math';
import { driveParams } from '../../../sim/drivetrain';
import { viewAngleOf } from '../../../sim/field';
import { BB_HOOD_DEFAULT_DEG } from '../config';
import { bbIsTurreted, bbLauncherOf, bbTurretFor } from '../mechs';
import { bbAimTarget } from '../play';
import { bbAimHeading, bbTurretOnTarget, bbTurretSolution } from '../robot';

/**
 * THE MOVES A PROGRAMMED STEP IS MADE OF — a straight line, a turn, an aim.
 *
 * Nothing here looks at the rest of the field. A line that crosses a HIVE leg or a partner runs into
 * it, and a shot from too far falls short: the program is what the robot does, right or wrong. The
 * AI drivers' routing (`../ai/`) is deliberately not used.
 */

/** how close a DRIVE stops (in), and how square a heading is held (rad) */
export const MOVE_TOL = 0.75;
export const TURN_TOL = 0.04;
/** a shot waits for the launcher to be this close to its aim (rad), and for the robot to stop turning */
const AIM_TOL = 0.03;
const STILL_TURN = 0.3;
const TURN_GAIN = 4;

export const still = (): RobotCommand => ({ driveX: 0, driveY: 0, rotate: 0, leftDrive: 0, rightDrive: 0, intake: false, fire: false });

/** sticks for a velocity in the WORLD frame, `speed` 0..1 of the top one, turning `turn` -1..1 */
function sticks(r: RobotState, dir: Vec2, speed: number, turn: number): RobotCommand {
  const out = still();
  const dp = driveParams(r.spec, r.butterflyTank);
  const v = rot({ x: dir.x * speed, y: dir.y * speed }, -r.heading);
  if (dp.saturation === 'tank') {
    const room = 1 - Math.abs(turn);
    const f = clamp(v.x, -room, room);
    out.leftDrive = clamp(f - turn, -1, 1);
    out.rightDrive = clamp(f + turn, -1, 1);
    return out;
  }
  // a mecanum slides slower than it rolls: ask for more sideways, so the path is the line asked for
  if (dp.strafeMult > 0) v.y /= dp.strafeMult;
  const over = Math.max(1, hyp(v.x, v.y));
  v.x /= over;
  v.y /= over;
  const s = r.fieldCentric ? rot(rot(v, r.heading), viewAngleOf(r.alliance)) : { x: -v.y, y: v.x };
  out.driveX = clamp(s.x, -1, 1);
  out.driveY = clamp(s.y, -1, 1);
  out.rotate = turn;
  return out;
}

const turnTo = (r: RobotState, heading: number, cap: number): number => {
  const err = wrapAngle(heading - r.heading);
  // led by the spin it already has, or a heavy robot swings past
  return Math.abs(err) < TURN_TOL * 0.5 ? 0 : clamp((err - r.angVel * 0.08) * TURN_GAIN, -cap, cap);
};

export interface Move {
  cmd: RobotCommand;
  done: boolean;
  /** what is left of it. A move whose `left` stops shrinking is stuck */
  left: number;
}

export function turnMove(r: RobotState, heading: number, speed: number): Move {
  const err = Math.abs(wrapAngle(heading - r.heading));
  return { cmd: sticks(r, { x: 0, y: 0 }, 0, turnTo(r, heading, speed)), done: err <= TURN_TOL && Math.abs(r.angVel) < 0.5, left: err * 12 };
}

/** which end of a TANK leads: the one that needs the smaller turn from where it points now */
export function tankLead(r: RobotState, to: Vec2): 1 | -1 {
  return Math.abs(wrapAngle(datan2(to.y - r.pos.y, to.x - r.pos.x) - r.heading)) <= Math.PI / 2 ? 1 : -1;
}

/** straight to a point. `heading` null keeps the one it has; `lead` is a tank's, from `tankLead` */
export function driveMove(r: RobotState, to: Vec2, heading: number | null, speed: number, lead: 1 | -1): Move {
  const dp = driveParams(r.spec, r.butterflyTank);
  const dx = to.x - r.pos.x;
  const dy = to.y - r.pos.y;
  const dist = hyp(dx, dy);
  const tank = dp.saturation === 'tank';
  const v = hyp(r.vel.x, r.vel.y);
  // a tank cannot correct the last inches sideways: it is there once the point is beside it
  const ahead = (dx * dcos(r.heading) + dy * dsin(r.heading)) * lead;
  const there = dist <= MOVE_TOL || (tank && dist < 4 && ahead <= MOVE_TOL);
  if (there) {
    const turned = heading === null ? null : turnMove(r, heading, speed);
    return { cmd: turned?.cmd ?? still(), done: v < 10 && (turned?.done ?? true), left: turned?.left ?? 0 };
  }
  const slow = Math.min(1, (Math.sqrt(dp.accel * 1.1 * Math.max(0, dist - MOVE_TOL)) + 5) / dp.maxSpeed);
  const pace = Math.min(speed, slow);
  const dir = { x: dx / dist, y: dy / dist };
  if (!tank) return { cmd: sticks(r, dir, pace, turnTo(r, heading ?? r.heading, speed)), done: false, left: 100 + dist };
  const face = wrapAngle(datan2(dy, dx) + (lead > 0 ? 0 : Math.PI));
  const err = Math.abs(wrapAngle(face - r.heading));
  // it faces its line first and then drives it, trimming on the way until the point is too near to aim at
  const go = err < 0.12 || (v > 8 && err < 0.5);
  return { cmd: sticks(r, dir, go ? pace : 0, dist < 5 && go ? 0 : turnTo(r, face, Math.max(speed, 0.3))), done: false, left: 100 + dist + err * 12 };
}

/**
 * FIRE AT THIS SIDE'S CELL of the robot's own HIVE — the nearer one (`bbAimTarget`), at the height it
 * has when it is UP. A CELL that is down, swinging or out of range is shot at all the same.
 */
export function shootMove(world: World, r: RobotState): RobotCommand {
  const target = bbAimTarget(world, r);
  const launcher = bbLauncherOf(r.spec, BB_HOOD_DEFAULT_DEG);
  const out = still();
  if (bbIsTurreted(launcher)) {
    // the turrets track the target by themselves; wait for the ones that have something to throw
    const used = new Set(r.hopper.map((c) => bbTurretFor(launcher, c === 'red' || c === 'blue')));
    out.fire = [...used].every((w) => {
      const s = bbTurretSolution(r, target, w);
      return s !== null && bbTurretOnTarget(r, s, w, AIM_TOL);
    });
    return out;
  }
  const heading = bbAimHeading(r, target);
  if (heading === null) return out;
  const cmd = sticks(r, { x: 0, y: 0 }, 0, turnTo(r, heading, 1));
  cmd.fire = Math.abs(wrapAngle(heading - r.heading)) <= AIM_TOL && Math.abs(r.angVel) < STILL_TURN;
  return cmd;
}
