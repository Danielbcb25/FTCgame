import type { Alliance, RobotCommand, RobotSpec, StartPose, Vec2, World } from '../../../types';
import { SIM_DT } from '../../../config';
import { clamp, rot } from '../../../math';
import { viewAngleOf } from '../../../sim/field';
import { DEFAULT_ASSISTS } from '../../../sim/spawn';
import { bbParkedNow } from '../score';
import { BIOBUZZ_SIM } from '../sim';
import { BB_HALF_X, BB_HALF_Y } from '../config';
import { bbAimTarget, bbCellSideOf } from '../play';
import { bbStartBox } from '../start';
import { shootMove, still } from './moves';

/**
 * A ROBOT TO TRY POSITIONS WITH — put it down or drive it, and read where it is.
 *
 * It is the match physics on a free-play field, so a pose read here is one the robot can really
 * stand in: dropped into a FLOWER it is pushed out, and the number shown is where it ended up.
 * `shoot` is the program's own `atirar()` with this side's CELL up: does it score from here?
 *
 * Poses are in the program's frame (blue); `world` is the actual one for `alliance`.
 */

export interface ShotTest {
  running: boolean;
  /** elements thrown so far, and how many of those a CELL of the alliance's HIVE took */
  thrown: number;
  scored: number;
  of: number;
}

export interface PoseSandbox {
  readonly world: World;
  /** where the robot is, program frame */
  readonly pose: StartPose;
  readonly shot: ShotTest | null;
  readonly parked: boolean;
  /** some of the robot is over the centre line: taking elements there is a foul in AUTO (G402) */
  readonly overLine: boolean;
  place(p: StartPose): void;
  /** `x`, `y` as the field is drawn (+x right, +y up), `turn` counter-clockwise, all -1..1 */
  tick(input: { x: number; y: number; turn: number }): void;
  /** reload the robot and throw everything from where it stands */
  shoot(): void;
}

const SHOT_TICKS = 6 * 60;
/** a robot that has not let go of anything by now is not going to */
const HOLD_TICKS = 2.5 * 60;

export function createPoseSandbox(o: { spec: RobotSpec; alliance: Alliance; pose: StartPose; seed?: number }): PoseSandbox {
  const red = o.alliance === 'red';
  const build = (): World =>
    BIOBUZZ_SIM.createWorld('free', o.seed ?? 1, [{ id: 0, alliance: o.alliance, spec: o.spec, assists: { ...DEFAULT_ASSISTS, autoFire: false }, startIndex: 0 }], undefined, '2d');
  let world = build();
  let shot: (ShotTest & { ids: number[]; hit: Set<number>; ticks: number }) | null = null;

  const put = (p: StartPose): void => {
    const b = bbStartBox(o.spec, { x: 0, y: 0, headingDeg: p.headingDeg });
    const x = clamp(p.x, -BB_HALF_X - b.x0, BB_HALF_X - b.x1);
    const y = clamp(p.y, -BB_HALF_Y - b.y0, BB_HALF_Y - b.y1);
    const r = world.robots[0];
    r.pos = red ? { x: -x, y: -y } : { x, y };
    r.heading = ((p.headingDeg + (red ? 180 : 0)) * Math.PI) / 180;
    r.turretHeading = r.heading;
    r.vel = { x: 0, y: 0 };
    r.angVel = 0;
  };
  const pose = (): StartPose => {
    const r = world.robots[0];
    const deg = (r.heading * 180) / Math.PI - (red ? 180 : 0);
    return { x: red ? -r.pos.x : r.pos.x, y: red ? -r.pos.y : r.pos.y, headingDeg: ((deg % 360) + 360) % 360 };
  };
  put(o.pose);

  return {
    get world() {
      return world;
    },
    get pose() {
      return pose();
    },
    get shot() {
      return shot;
    },
    get parked() {
      return bbParkedNow(world.robots[0]);
    },
    get overLine() {
      return bbStartBox(o.spec, pose()).x0 < 0;
    },
    place(p: StartPose): void {
      shot = null;
      put(p);
    },
    tick(input): void {
      const r = world.robots[0];
      const cmd: RobotCommand = shot?.running ? { ...shootMove(world, r), noAssist: true } : still();
      if (!shot?.running) {
        const tank = r.spec.drivetrain === 'tank';
        // the stick is the driver's, who stands behind a wall: undo that view so "up" is up on screen
        const s: Vec2 = rot({ x: input.x, y: input.y }, viewAngleOf(o.alliance));
        r.fieldCentric = true;
        cmd.driveX = clamp(s.x, -1, 1);
        cmd.driveY = clamp(s.y, -1, 1);
        cmd.rotate = clamp(input.turn, -1, 1);
        // a tank cannot slide: up and down are its own forward and back, left and right turn it
        const turn = clamp(input.turn - (tank ? input.x : 0), -1, 1);
        cmd.leftDrive = clamp(input.y - turn, -1, 1);
        cmd.rightDrive = clamp(input.y + turn, -1, 1);
      }
      BIOBUZZ_SIM.step(world, SIM_DT, new Map([[0, cmd]]));
      world.events.length = 0;
      if (!shot || !shot.running) return;
      shot.ticks++;
      shot.thrown = 0;
      let busy = false;
      for (const id of shot.ids) {
        const b = world.balls.find((x) => x.id === id);
        const st = b?.state;
        if (st?.kind === 'held') {
          busy = true;
          continue;
        }
        shot.thrown++;
        if (st?.kind === 'flight') busy = true;
        if (st?.kind === 'element' && st.el === `hive:${o.alliance}`) shot.hit.add(id);
      }
      shot.scored = shot.hit.size;
      if (!busy || shot.ticks >= (shot.thrown === 0 ? HOLD_TICKS : SHOT_TICKS)) shot.running = false;
    },
    shoot(): void {
      const p = pose();
      world = build();
      put(p);
      const hive = world.biobuzz?.hives[o.alliance];
      if (hive) hive.up = bbCellSideOf(bbAimTarget(world, world.robots[0]));
      const ids = world.balls.flatMap((b) => (b.state.kind === 'held' && b.state.robot === 0 ? [b.id] : []));
      shot = { running: ids.length > 0, thrown: 0, scored: 0, of: ids.length, ids, hit: new Set(), ticks: 0 };
    },
  };
}
