import { hyp, rot } from '../../../math';
import type { Alliance, RobotSpec, StartPose, Vec2 } from '../../../types';
import { BB_FLOWERS, BB_LZ, BB_PLACE_REACH, BB_SIDE_ROLLER_REACH, BB_START_POSES, bbSideRollerY } from '../config';
import { bbIntakeKindOf } from '../mechs';
import { bbMouths, bbPlacePointLocal, mouthAxes } from '../robot';
import { robotCan } from './hardware';
import { bbSnapStart } from '../start';

/**
 * PLACES WITH NAMES, so nobody has to know that the LOADING ZONE is at (61, -35).
 *
 * Everything is in the program's frame (blue; red runs it rotated 180°). The rotation swaps the
 * REAR and AUDIENCE walls, so a name that mentions one goes through `sideName`.
 */

export interface AutoPlace {
  id: string;
  name: string;
  x: number;
  y: number;
  deg: number | null;
}

/** a name as `alliance` sees it: `fundo` and `público` trade places for red */
export function sideName(name: string, alliance: Alliance): string {
  return alliance === 'blue' ? name : name.replace(/fundo|público/g, (w) => (w === 'fundo' ? 'público' : 'fundo'));
}

const LZ = BB_LZ.blue;

/** where any robot goes. Both shooting points were tried with every preset: all of a full hopper
 * lands when that side's CELL is up. The LOADING ZONE one is a PARK clear of the wall, because a
 * robot that started on the side wall and ends against it has not made LEAVE */
export const AUTO_PLACES: readonly AutoPlace[] = [
  { id: 'lz', name: 'LOADING ZONE', x: Math.round(LZ.x0 - 4), y: Math.round((LZ.y0 + LZ.y1) / 2), deg: null },
  { id: 'tiro-fundo', name: 'Ponto de tiro, lado do fundo', x: 30, y: 36, deg: -120 },
  { id: 'tiro-publico', name: 'Ponto de tiro, lado do público', x: 30, y: -36, deg: 120 },
  { id: 'hive-fundo', name: 'HIVE, lado do fundo', x: 13, y: 46, deg: -90 },
  { id: 'hive-publico', name: 'HIVE, lado do público', x: 13, y: -46, deg: 90 },
  { id: 'garden', name: 'GARDEN', x: 58, y: 56, deg: 90 },
  { id: 'meio', name: 'Meio da sua metade', x: 40, y: 25, deg: null },
];

const round1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * WHERE THIS ROBOT STANDS TO USE A FLOWER, flush on its foot: each mechanism reaches from its own
 * edge, and side rollers with one END of the intake, so no one point serves two builds. A robot
 * with nothing that reaches a FLOWER gets none.
 */
function flowerPlaces(spec: RobotSpec): AutoPlace[] {
  /** the point of the robot (its own frame) that goes on the FLOWER's axis, and the way it faces */
  const uses: { id: string; name: string; at: Vec2; out: Vec2 }[] = [];
  if (robotCan(spec, { k: 'flower', n: 1 })) {
    const ax = mouthAxes(bbMouths(spec)[0], spec.length / 2, spec.width / 2);
    const rollers = bbIntakeKindOf(spec) === 'siderollers';
    const u = ax.uOut + (rollers ? (BB_SIDE_ROLLER_REACH.out[0] + BB_SIDE_ROLLER_REACH.out[1]) / 2 + (BB_SIDE_ROLLER_REACH.edgeGrip ?? 0) - 0.7 : BB_PLACE_REACH);
    const v = rollers ? bbSideRollerY(ax.half) : 0;
    uses.push({ id: 'coletar', name: 'coletar', at: { x: ax.n.x * u + ax.p.x * v, y: ax.n.y * u + ax.p.y * v }, out: ax.n });
  }
  const lift = bbPlacePointLocal(spec);
  if (lift) {
    const side = Math.abs(lift.x) > spec.length / 2 ? { x: Math.sign(lift.x), y: 0 } : { x: 0, y: Math.sign(lift.y) };
    uses.push({ id: 'colocar', name: 'colocar', at: lift, out: side });
  }
  return uses.flatMap((m) =>
    BB_FLOWERS.filter((f) => f.x > 0).map((f) => {
      const side = f.wall === 'right';
      const wall = side ? 0 : f.wall === 'rear' ? 90 : -90;
      const deg = wall - (m.out.x > 0 ? 0 : m.out.x < 0 ? 180 : m.out.y > 0 ? 90 : -90);
      const off = rot(m.at, (deg * Math.PI) / 180);
      const p = roundPose({ x: f.x - off.x, y: f.y - off.y, headingDeg: deg });
      return { id: `flower-${side ? 'lateral' : 'parede'}-${m.id}`, name: `FLOWER ${side ? 'da lateral' : f.wall === 'rear' ? 'do fundo' : 'do público'}, para ${m.name}`, ...p };
    }),
  );
}

/** every place a program for this robot can name */
export const placesFor = (spec: RobotSpec): AutoPlace[] => [...AUTO_PLACES, ...flowerPlaces(spec)];

/** the place a point is at, for a step's label */
export const placeAt = (places: readonly AutoPlace[], x: number, y: number): AutoPlace | null => places.find((p) => Math.abs(p.x - x) < 0.05 && Math.abs(p.y - y) < 0.05) ?? null;

export interface StartPlace {
  id: string;
  name: string;
  /** before the seat: `startPoseOf` pushes it against the wall for the actual robot */
  pose: StartPose;
}

const at = (i: number): StartPose => ({ x: BB_START_POSES[i].pos.x, y: BB_START_POSES[i].pos.y, headingDeg: Math.round((BB_START_POSES[i].heading * 180) / Math.PI + 360) % 360 });

/** G304 wants the robot on its own half, touching a wall, clear of the FLOWERS and LOADING ZONE:
 * these are the stretches of wall that leaves, walked from the rear centre round to the audience */
export const START_PLACES: readonly StartPlace[] = [
  { id: 'fundo-centro', name: 'Parede do fundo, junto ao centro', pose: { x: 11, y: 62, headingDeg: 270 } },
  { id: 'fundo-meio', name: 'Parede do fundo, no meio', pose: at(0) },
  { id: 'fundo-canto', name: 'Parede do fundo, no canto', pose: { x: 54, y: 62, headingDeg: 270 } },
  { id: 'lateral-fundo', name: 'Lateral, perto do fundo', pose: at(2) },
  { id: 'lateral-meio', name: 'Lateral, no meio', pose: { x: 62, y: 5, headingDeg: 180 } },
  { id: 'lateral-lz', name: 'Lateral, junto da LOADING ZONE', pose: { x: 62, y: -11, headingDeg: 180 } },
  { id: 'lateral-publico', name: 'Lateral, perto do público', pose: at(3) },
  { id: 'publico-canto', name: 'Parede do público, perto do canto', pose: at(1) },
  { id: 'publico-centro', name: 'Parede do público, junto ao centro', pose: { x: 9, y: -62, headingDeg: 90 } },
];

/** the legal pose nearest to `pose` for this robot, rounded inwards to a tenth where that stays legal */
export function startPoseOf(spec: RobotSpec, pose: StartPose): StartPose {
  return bbSnapStart(spec, pose, 'blue');
}

/** the named place a program starts from, or null for one the player dragged to */
export function startPlaceOf(spec: RobotSpec, pose: StartPose): StartPlace | null {
  return (
    START_PLACES.find((p) => {
      const s = startPoseOf(spec, { ...p.pose, headingDeg: pose.headingDeg });
      return hyp(s.x - pose.x, s.y - pose.y) < 1.5;
    }) ?? null
  );
}

/** the eight directions a player picks from instead of typing degrees */
export const DIRECTIONS: readonly { deg: number; arrow: string }[] = [
  { deg: 0, arrow: '→' },
  { deg: 45, arrow: '↗' },
  { deg: 90, arrow: '↑' },
  { deg: 135, arrow: '↖' },
  { deg: 180, arrow: '←' },
  { deg: -135, arrow: '↙' },
  { deg: -90, arrow: '↓' },
  { deg: -45, arrow: '↘' },
];

/** the arrow for a heading as the field on screen shows it */
export function arrowOf(deg: number, alliance: Alliance): string {
  const shown = deg + (alliance === 'red' ? 180 : 0);
  return DIRECTIONS[((Math.round(shown / 45) % 8) + 8) % 8].arrow;
}

export const roundPose = (p: StartPose): { x: number; y: number; deg: number } => {
  const d = ((((Math.round(p.headingDeg) + 180) % 360) + 360) % 360) - 180;
  return { x: round1(p.x), y: round1(p.y), deg: d === -180 ? 180 : d };
};
