import type { SoloPlan } from '../game';
import { parseProgram, type AutoProgram } from '../games/biobuzz/auto/program';
import { createAutoRunner } from '../games/biobuzz/auto/runner';
import { loadAutos } from './autoStore';

/** the op-mode for one program, or null when it does not compile: a broken program is not run */
export function autoDriverFor(p: AutoProgram | null | undefined): SoloPlan['autoDriver'] | null {
  if (!p) return null;
  const { steps, errors } = parseProgram(p.code);
  if (errors.length > 0) return null;
  return (robotId, seed) => createAutoRunner(robotId, steps, seed);
}

/** what Solo practice runs in AUTO and the anchor it starts from, or null for a hand-driven one */
export function practiceAutoPlan(): { plan: SoloPlan; startIndex: number | null } | null {
  const s = loadAutos();
  const program = s.programs.find((p) => p.id === s.practiceId);
  const autoDriver = autoDriverFor(program);
  return autoDriver && program ? { plan: { autoDriver }, startIndex: program.startIndex } : null;
}
