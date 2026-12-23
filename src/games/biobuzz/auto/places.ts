import { hyp } from '../../../math';
import type { Alliance, RobotSpec, StartPose } from '../../../types';
import { BB_LZ, BB_START_POSES } from '../config';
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

/** where a program usually drives to */
export const AUTO_PLACES: readonly AutoPlace[] = [
  { id: 'lz', name: 'LOADING ZONE', x: Math.round(LZ.x0 + 1), y: Math.round((LZ.y0 + LZ.y1) / 2), deg: null },
  { id: 'hive-frente', name: 'Ao lado da HIVE', x: 40, y: 0, deg: 180 },
  { id: 'hive-fundo', name: 'HIVE, lado do fundo', x: 13, y: 46, deg: -90 },
  { id: 'hive-publico', name: 'HIVE, lado do público', x: 13, y: -46, deg: 90 },
  { id: 'flower-lateral', name: 'FLOWER da lateral', x: 52, y: 23.4, deg: 0 },
  { id: 'flower-publico', name: 'FLOWER do público', x: 23.4, y: -52, deg: -90 },
  { id: 'garden', name: 'GARDEN', x: 58, y: 56, deg: 90 },
  { id: 'meio', name: 'Meio da sua metade', x: 40, y: 25, deg: null },
];

/** the place a point is at, for a step's label */
export const placeAt = (x: number, y: number): AutoPlace | null => AUTO_PLACES.find((p) => Math.abs(p.x - x) < 0.05 && Math.abs(p.y - y) < 0.05) ?? null;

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

const round1 = (v: number): number => Math.round(v * 10) / 10;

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
