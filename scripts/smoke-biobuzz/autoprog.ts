/**
 * THE PROGRAMMED AUTO — the language, the runner that drives it, and the editor's simulation.
 * A runner is an ordinary command source, so the claims worth making are that a program means the
 * same thing for both alliances and both solvers, repeats exactly, and stops at the buzzer.
 */
import { SIM_DT } from '../../src/config';
import { startMatch } from '../../src/sim/match';
import { DEFAULT_ASSISTS } from '../../src/sim/spawn';
import { BB_START_POSES } from '../../src/games/biobuzz/config';
import { BB_STARTER_BOTS } from '../../src/games/biobuzz/presets';
import { bbParkedNow } from '../../src/games/biobuzz/score';
import { BIOBUZZ_SIM } from '../../src/games/biobuzz/sim';
import { AUTO_MAX_FLAT, coerceProgram, flatten, formatProgram, parseProgram } from '../../src/games/biobuzz/auto/program';
import { createAutoRunner } from '../../src/games/biobuzz/auto/runner';
import { createAutoSim, type AutoSimInput, type AutoSimResult } from '../../src/games/biobuzz/auto/simulate';
import type { RobotCommand } from '../../src/types';
import type { Check } from './harness';

const ALL = ['# tudo', 'velocidade(80)', 'coletor(desligado)', 'dirigir(44, 30)', 'dirigir(-1.5, 0, -90)', 'girar(180)', 'repetir(2)', '  coletar(3)', '  repetir(3)', '    atirar()', '  fim', 'fim', 'esperar(0.5)', 'estacionar_faltando(5)', 'estacionar()'].join('\n');

export function autoProgChecks(check: Check): void {
  // ── the language ──────────────────────────────────────────────────────────
  const all = parseProgram(ALL);
  check('AUTOPROG: a program using every command parses', all.errors.length === 0, JSON.stringify(all.errors));
  check('AUTOPROG: text → steps → text is the same text', formatProgram(all.steps) === ALL);
  check('AUTOPROG: nested repeats unroll (2 × (1 + 3) + 8)', flatten(all.steps).length === 16, String(flatten(all.steps).length));
  const bad: [string, number][] = [
    ['voar(3)', 1],
    ['atirar', 1],
    ['atirar()\ndirigir(1)', 2],
    ['dirigir(900, 0)', 1],
    ['dirigir(1,5; 2)', 1],
    ['coletar(5)', 1],
    ['coletar(1.5)', 1],
    ['esperar(NaN)', 1],
    ['repetir(2)\natirar()', 1],
    ['atirar()\nfim', 2],
    ['coletor(talvez)', 1],
  ];
  for (const [code, line] of bad) {
    const e = parseProgram(code).errors;
    check(`AUTOPROG: “${code.replace(/\n/g, ' / ')}” is an error on line ${line}`, e.length > 0 && e[0].line === line, JSON.stringify(e));
  }
  const bomb = parseProgram('repetir(10)\n'.repeat(12) + 'atirar()\n' + 'fim\n'.repeat(12));
  check('AUTOPROG: 10^12 steps of nested repeats is refused, not unrolled', bomb.errors.length > 0 && flatten(bomb.steps).length <= AUTO_MAX_FLAT + 1);
  check('AUTOPROG: stored junk is not a program', [null, 3, {}, { id: 'a' }, { id: '', code: '' }].every((x) => coerceProgram(x) === null));

  // ── the runner ────────────────────────────────────────────────────────────
  const sim = (code: string, o: Partial<AutoSimInput> = {}): AutoSimResult => {
    const s = createAutoSim({ steps: parseProgram(code).steps, spec: BB_STARTER_BOTS[0], assists: DEFAULT_ASSISTS, alliance: 'blue', startIndex: 0, seed: 1, physics: '2d', ...o });
    while (!s.advance(600));
    return s.result();
  };
  const SAFE = 'velocidade(60)\ndirigir(44, 30)\nestacionar()';
  const CYCLE = 'estacionar_faltando(5)\natirar()\nrepetir(4)\n  coletar(4)\n  atirar()\nfim';
  for (const physics of ['2d', '3d'] as const) {
    for (const alliance of ['blue', 'red'] as const) {
      const r = sim(SAFE, { alliance, physics });
      check(`AUTOPROG (${physics}, ${alliance}): drive and park is LEAVE 3 + PARK 5, no fouls`, r.leave === 3 && r.park === 5 && r.foulPts === 0, JSON.stringify({ ...r, path: 0 }));
      const at = r.path[Math.min(r.path.length - 1, Math.ceil((r.log[1]?.t1 ?? 0) * 10))];
      const side = alliance === 'blue' ? 1 : -1;
      check(`AUTOPROG (${physics}, ${alliance}): dirigir(44, 30) reaches (44, 30) in the alliance's frame`,
        r.log[1]?.end === 'ok' && Math.hypot(at.x - 44 * side, at.y - 30 * side) < 5, `${JSON.stringify(r.log[1])} at ${at.x.toFixed(1)},${at.y.toFixed(1)}`);
    }
    const c = sim(CYCLE, { physics, spec: BB_STARTER_BOTS[1] });
    check(`AUTOPROG (${physics}): shoot, collect and shoot tips the HIVE and parks, clean`, c.tips >= 1 && c.park === 5 && c.foulPts === 0, JSON.stringify({ ...c, path: 0, log: 0 }));
  }
  const a = sim(CYCLE);
  const b = sim(CYCLE);
  check('AUTOPROG: the same program and seed is the same AUTO', JSON.stringify(a) === JSON.stringify(b));
  for (let i = 0; i < BB_START_POSES.length; i++) {
    const r = sim('estacionar()', { startIndex: i });
    check(`AUTOPROG: estacionar() parks from start ${i}`, r.park === 5 && r.foulPts === 0, JSON.stringify({ park: r.park, leave: r.leave, foul: r.foulPts, calls: r.calls }));
  }
  // G402, example A: the program that raids the other half is told what it cost
  const raid = sim('atirar()\ncoletor(ligado)\ndirigir(-40, 48)\ndirigir(-48, 35, 180)\ndirigir(-60, 35, 180)\ndirigir(-60, 20, 180)');
  check('AUTOPROG: taking elements from the opponent’s half costs one MAJOR (G402)', raid.foulPts === 20 && raid.calls.length === 1, JSON.stringify({ foul: raid.foulPts, calls: raid.calls, log: raid.log.map((l) => l.end) }));

  // it lets go at the buzzer, and an empty program is a robot that stands still
  const w = BIOBUZZ_SIM.createWorld('match', 1, [{ id: 0, alliance: 'blue', spec: BB_STARTER_BOTS[0], assists: DEFAULT_ASSISTS, startIndex: 0 }]);
  const runner = createAutoRunner(0, parseProgram('repetir(10)\n  esperar(30)\nfim').steps, 1);
  check('AUTOPROG: no command before the match starts', runner.auto(w) === null);
  startMatch(w);
  let drove = 0;
  let late = 0;
  for (let t = 0; t < 40 * 60; t++) {
    const c = runner.auto(w);
    if (c) drove++;
    if (c && w.match.phase !== 'auto') late++;
    BIOBUZZ_SIM.step(w, SIM_DT, new Map<number, RobotCommand>(c ? [[0, c]] : []));
  }
  check('AUTOPROG: it holds the sticks for the 30 s of AUTO and not a tick more', late === 0 && Math.abs(drove - 1800) <= 2, `${drove} / ${late}`);
  // PARK is assessed at the END of AUTO: a finished program that is shoved out goes back in
  {
    const pw = BIOBUZZ_SIM.createWorld('match', 1, [{ id: 0, alliance: 'blue', spec: BB_STARTER_BOTS[0], assists: DEFAULT_ASSISTS, startIndex: 0 }]);
    const pr = createAutoRunner(0, parseProgram('estacionar()').steps, 1);
    startMatch(pw);
    let shoved = false;
    for (let t = 0; t < 1800; t++) {
      const c = pr.auto(pw);
      if (!shoved && t > 900 && pr.line === null) {
        shoved = true;
        pw.robots[0].pos = { x: 44, y: 10 };
      }
      BIOBUZZ_SIM.step(pw, SIM_DT, new Map<number, RobotCommand>(c ? [[0, c]] : []));
    }
    check('AUTOPROG: a parked robot that is pushed out parks again', shoved && bbParkedNow(pw.robots[0]), JSON.stringify({ shoved, at: pw.robots[0].pos }));
  }
  const idle = sim('');
  check('AUTOPROG: an empty program scores nothing and crashes nothing', idle.total === 0 && idle.log.length === 0, JSON.stringify(idle.log));
}
