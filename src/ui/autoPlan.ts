import type { GameSettings, SoloPlan } from '../game';
import { parseProgram, type AutoProgram } from '../games/biobuzz/auto/program';
import { startPoseOf } from '../games/biobuzz/auto/places';
import { createAutoRunner } from '../games/biobuzz/auto/runner';
import { loadAutos } from './autoStore';

/** the op-mode for one program, or null when it does not compile: a broken program is not run */
export function autoDriverFor(p: AutoProgram | null | undefined): SoloPlan['autoDriver'] | null {
  if (!p) return null;
  const { steps, errors } = parseProgram(p.code);
  if (errors.length > 0) return null;
  return (robotId, seed) => createAutoRunner(robotId, steps, seed);
}

/** the settings a program is played with: its own start when it has one, else the player's. The
 * start is seated for THIS robot: it may have been placed with a smaller one (career, a rebuild) */
export function withProgramStart<T extends Pick<GameSettings, 'startIndex' | 'startPose' | 'spec'>>(s: T, p: AutoProgram): T {
  if (p.startPose) return { ...s, startPose: startPoseOf(s.spec, p.startPose) };
  return p.startIndex === null ? s : { ...s, startIndex: p.startIndex, startPose: null };
}

/** what Solo practice runs in AUTO, or null for a hand-driven one */
export function practiceAutoPlan(): { plan: SoloPlan; program: AutoProgram } | null {
  const s = loadAutos();
  const program = s.programs.find((p) => p.id === s.practiceId);
  const autoDriver = autoDriverFor(program);
  return autoDriver && program ? { plan: { autoDriver }, program } : null;
}
