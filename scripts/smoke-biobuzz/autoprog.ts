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
import { blockRange, depths, duplicateBlock, gapAfter, insertAt, moveBlock, nudgeBlock, removeBlock } from '../../src/games/biobuzz/auto/edit';
import { arrowOf, AUTO_PLACES, sideName, START_PLACES, startPlaceOf, startPoseOf } from '../../src/games/biobuzz/auto/places';
import { createPoseSandbox } from '../../src/games/biobuzz/auto/sandbox';
import { bbEvalStart } from '../../src/games/biobuzz/start';
import { defaultSettings } from '../../src/settings';
import { withProgramStart } from '../../src/ui/autoPlan';
import { AUTO_TEMPLATES } from '../../src/ui/autoStore';
import type { RobotCommand, RobotSpec } from '../../src/types';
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
  // ── editing as blocks ─────────────────────────────────────────────────────
  {
    const steps = all.steps;
    const good = (s: typeof steps): boolean => parseProgram(formatProgram(s)).errors.length === 0;
    let bad = '';
    for (let i = 0; i < steps.length; i++) {
      for (let g = 0; g <= steps.length; g++) {
        const m = moveBlock(steps, i, g);
        const [a, b] = blockRange(steps, i);
        if ((m === null) !== (g >= a && g <= b)) bad ||= `move ${i}→${g} refused wrongly`;
        if (m && (!good(m.steps) || m.steps.length !== steps.length || m.steps[m.at].k !== steps[a].k)) bad ||= `move ${i}→${g}`;
      }
      const up = nudgeBlock(steps, i, -1);
      const down = nudgeBlock(steps, i, 1);
      const dup = duplicateBlock(steps, i);
      if ((up && !good(up.steps)) || (down && !good(down.steps)) || !good(dup.steps) || !good(removeBlock(steps, i))) bad ||= `edit ${i}`;
    }
    check('AUTOPROG: no block can be moved, copied or removed into a program that does not parse', bad === '', bad);
    const r = steps.findIndex((s) => s.k === 'repeat');
    const into = insertAt(steps, gapAfter(steps, r), [{ k: 'park' }]);
    check('AUTOPROG: with a repeat selected the next block goes inside it', into[r + 1].k === 'park' && depths(into)[r + 1] === 1, JSON.stringify(depths(into)));
    check('AUTOPROG: with nothing selected the next block goes last', gapAfter(steps, null) === steps.length);
  }

  // ── starts and places ─────────────────────────────────────────────────────
  {
    const builds: RobotSpec[] = [...BB_STARTER_BOTS, defaultSettings().spec];
    const off: string[] = [];
    for (const [n, spec] of builds.entries()) {
      for (const p of START_PLACES) {
        for (let d = 0; d < 360; d += 45) {
          const s = startPoseOf(spec, { ...p.pose, headingDeg: d });
          if (!bbEvalStart(spec, s, 'blue').legal || startPlaceOf(spec, s)?.id !== p.id) off.push(`${n} ${p.id} ${d}°`);
        }
      }
    }
    check(`AUTOPROG: ${START_PLACES.length} named starts are legal (G304) and told apart, in 8 directions, for ${builds.length} robots`, off.length === 0, off.slice(0, 6).join(', '));
    check('AUTOPROG: red reads the rear wall as the audience wall', sideName('Parede do fundo', 'red') === 'Parede do público' && sideName('HIVE, lado do público', 'red') === 'HIVE, lado do fundo' && sideName('GARDEN', 'red') === 'GARDEN');
    check('AUTOPROG: a heading’s arrow is the one the field shows', arrowOf(90, 'blue') === '↑' && arrowOf(90, 'red') === '↓' && arrowOf(-180, 'blue') === '←');
    const old = coerceProgram({ id: 'a', name: 'b', code: '', startIndex: 2 });
    check('AUTOPROG: a program saved before starts could be placed still loads', old?.startIndex === 2 && old.startPose === null);
    const junk = coerceProgram({ id: 'a', name: 'b', code: '', startIndex: 2, startPose: { x: 'no', y: 0, headingDeg: 0 } });
    check('AUTOPROG: a junk start is no start', junk?.startPose === null);
    const mine = { startIndex: 1, startPose: { x: 1, y: 2, headingDeg: 3 }, spec: BB_STARTER_BOTS[0] };
    const base = { id: 'a', name: 'b', code: '', startIndex: null, startPose: null };
    check('AUTOPROG: a program with no start uses the player’s', withProgramStart(mine, base) === mine);
    check('AUTOPROG: an anchor replaces the player’s custom pose', withProgramStart(mine, { ...base, startIndex: 0 }).startPose === null);
    const seated = withProgramStart(mine, { ...base, startPose: { x: 20, y: 20, headingDeg: 0 } }).startPose!;
    check('AUTOPROG: a program’s own start is seated where it is legal', bbEvalStart(mine.spec, seated, 'blue').legal, JSON.stringify(seated));
    for (const t of AUTO_TEMPLATES) {
      const p = parseProgram(t.code);
      const s = withProgramStart({ startIndex: 0, startPose: null as typeof mine.startPose | null, spec: BB_STARTER_BOTS[0] }, { ...t, id: 'x' });
      const r = t.code === '' ? null : sim(t.code, { startIndex: s.startIndex, startPose: s.startPose });
      check(`AUTOPROG: the template “${t.name}” parses${r ? ', leaves, parks and fouls nobody' : ''}`, p.errors.length === 0 && (!r || (r.leave === 3 && r.park === 5 && r.foulPts === 0)), r ? JSON.stringify({ ...r, path: 0 }) : '');
    }
  }

  // ── the robot you try positions with ──────────────────────────────────────
  for (const alliance of ['blue', 'red'] as const) {
    const spec = { ...BB_STARTER_BOTS[0], drivetrain: 'mecanum' as const };
    const box = createPoseSandbox({ spec, alliance, pose: { x: 40, y: 0, headingDeg: 0 } });
    const sign = alliance === 'blue' ? 1 : -1;
    const r0 = { ...box.world.robots[0].pos };
    for (let t = 0; t < 30; t++) box.tick({ x: 0, y: 1, turn: 0 });
    const r1 = box.world.robots[0].pos;
    check(`AUTOPROG (${alliance}): “up” moves the test robot up the screen, and its pose is the program’s frame`, r1.y - r0.y > 5 && Math.abs(r1.x - r0.x) < 2 && Math.abs(box.pose.y - r1.y * sign) < 1e-9, JSON.stringify([r0, r1, box.pose]));
    box.place({ x: 500, y: -500, headingDeg: 45 });
    for (let t = 0; t < 20; t++) box.tick({ x: 0, y: 0, turn: 0 });
    check(`AUTOPROG (${alliance}): a robot dropped outside the field is put inside it`, box.pose.x < 70 && box.pose.y > -70, JSON.stringify(box.pose));
    const lz = AUTO_PLACES.find((p) => p.id === 'lz')!;
    box.place({ x: lz.x, y: lz.y, headingDeg: 0 });
    check(`AUTOPROG (${alliance}): the LOADING ZONE place is a PARK`, box.parked && !box.overLine);
    box.place({ x: -20, y: 40, headingDeg: 0 });
    check(`AUTOPROG (${alliance}): over the centre line is said`, box.overLine);
    const shot = (id: string): string => {
      const p = AUTO_PLACES.find((q) => q.id === id)!;
      box.place({ x: p.x, y: p.y, headingDeg: p.deg ?? 0 });
      box.shoot();
      for (let t = 0; t < 600 && box.shot!.running; t++) box.tick({ x: 1, y: 1, turn: 1 });
      return `${box.shot!.running} ${box.shot!.scored}/${box.shot!.thrown}/${box.shot!.of}`;
    };
    check(`AUTOPROG (${alliance}): a shot test tells a place that scores from one that does not`, shot('hive-fundo') === 'false 4/4/4' && shot('garden') === 'false 0/0/4', `${shot('hive-fundo')} · ${shot('garden')}`);
  }
  const idle = sim('');
  check('AUTOPROG: an empty program scores nothing and crashes nothing', idle.total === 0 && idle.log.length === 0, JSON.stringify(idle.log));
}
