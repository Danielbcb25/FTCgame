import type { StartPose } from '../../../types';
import { coerceStartPose } from '../../../sim/spawn';
import { BB_HALF_X, BB_HALF_Y, BB_LZ } from '../config';

/**
 * A PROGRAMMED AUTONOMOUS — the thing a team writes, as data and as text.
 *
 * ── TWO VIEWS OF ONE LIST ───────────────────────────────────────────────────
 * The program IS `AutoStep[]`. The block editor edits the list; the code editor edits the text
 * `formatProgram` prints and `parseProgram` reads. Neither is a copy of the other that can drift:
 * the store keeps the text (`AutoProgram.code`), and `parseProgram(formatProgram(s)) ≡ s` is a
 * smoke check.
 *
 * ── THE FRAME ───────────────────────────────────────────────────────────────
 * Coordinates are inches from the field centre, written for the BLUE alliance (own half x > 0),
 * headings in degrees with 0 along +x. The field is POINT-symmetric, so a red robot runs the same
 * program rotated 180° (`runner.ts`), and one program works on either side of every match.
 *
 * The verbs are Portuguese because the fork's own screens are.
 */

export type AutoStep =
  | { k: 'comment'; text: string }
  | { k: 'drive'; x: number; y: number; deg: number | null }
  | { k: 'turn'; deg: number }
  | { k: 'shoot' }
  | { k: 'wait'; s: number }
  | { k: 'intake'; on: boolean }
  | { k: 'speed'; pct: number }
  // mechanisms, each only on a robot that has it (`hardware.ts`)
  | { k: 'flower'; n: number }
  | { k: 'ramp'; out: boolean }
  | { k: 'place'; nectar: boolean }
  | { k: 'pass' }
  | { k: 'wheels'; tank: boolean }
  | { k: 'human' }
  | { k: 'repeat'; n: number }
  | { k: 'end' };

export type StepKind = AutoStep['k'];

/** the action a `repeat` unrolls to; `line` is the source step index, for the log and the editor */
export interface FlatStep {
  step: Exclude<AutoStep, { k: 'comment' | 'repeat' | 'end' }>;
  line: number;
}

export interface AutoError {
  /** 1-based source line */
  line: number;
  message: string;
}

/** a saved program */
export interface AutoProgram {
  id: string;
  name: string;
  code: string;
  /** the start anchor it was written from, or null for "whatever Match setup says" */
  startIndex: number | null;
  /** its own start, in the program's frame. Wins over `startIndex`; null for an anchor */
  startPose: StartPose | null;
}

export const AUTO_MAX_STEPS = 60;
export const AUTO_MAX_FLAT = 200;
export const AUTO_MAX_CODE = 6000;
export const AUTO_MAX_NAME = 32;
export const AUTO_MAX_REPEAT = 10;

/** what each verb is called in the text, and how many arguments it takes */
export const AUTO_VERBS: Record<Exclude<StepKind, 'comment'>, { verb: string; args: string; min: number; max: number }> = {
  drive: { verb: 'dirigir', args: 'x, y, ângulo?', min: 2, max: 3 },
  turn: { verb: 'girar', args: 'ângulo', min: 1, max: 1 },
  shoot: { verb: 'atirar', args: '', min: 0, max: 0 },
  wait: { verb: 'esperar', args: 'segundos', min: 1, max: 1 },
  intake: { verb: 'coletor', args: 'ligado | desligado', min: 1, max: 1 },
  speed: { verb: 'velocidade', args: '10 a 100', min: 1, max: 1 },
  flower: { verb: 'coletar_flor', args: 'quantidade', min: 1, max: 1 },
  ramp: { verb: 'rampa', args: 'aberta | fechada', min: 1, max: 1 },
  place: { verb: 'colocar', args: 'pollen | nectar', min: 1, max: 1 },
  pass: { verb: 'passar', args: '', min: 0, max: 0 },
  wheels: { verb: 'rodas', args: 'tanque | mecanum', min: 1, max: 1 },
  human: { verb: 'pedir_nectar', args: '', min: 0, max: 0 },
  repeat: { verb: 'repetir', args: 'vezes', min: 1, max: 1 },
  end: { verb: 'fim', args: '', min: 0, max: 0 },
};

/** the steps that are a choice of two words: which one means `true`, which `false` */
const WORDS = {
  intake: ['ligado', 'desligado'],
  ramp: ['aberta', 'fechada'],
  place: ['nectar', 'pollen'],
  wheels: ['tanque', 'mecanum'],
} as const;

/** commands that drove by themselves, and what to write now that a program only does what it says */
const GONE: Record<string, string> = {
  coletar: 'Use coletor(ligado) e dirigir(x, y) por cima dos elementos.',
  estacionar: 'Use dirigir(x, y) até a LOADING ZONE.',
  estacionar_faltando: 'Use dirigir(x, y) até a LOADING ZONE no fim do programa.',
};

const KIND_OF = new Map(Object.entries(AUTO_VERBS).map(([k, v]) => [v.verb, k as Exclude<StepKind, 'comment'>]));

const round1 = (v: number): number => {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r; // never -0: it would print as "0" and read back as a different value
};

/** degrees folded into (-180, 180] */
export function foldDeg(d: number): number {
  let v = d % 360;
  if (v > 180) v -= 360;
  if (v <= -180) v += 360;
  return round1(v);
}

/** the text of one step */
export function formatStep(s: AutoStep): string {
  switch (s.k) {
    case 'comment':
      return `# ${s.text}`.trimEnd();
    case 'drive':
      return s.deg === null ? `dirigir(${s.x}, ${s.y})` : `dirigir(${s.x}, ${s.y}, ${s.deg})`;
    case 'turn':
      return `girar(${s.deg})`;
    case 'shoot':
      return 'atirar()';
    case 'wait':
      return `esperar(${s.s})`;
    case 'intake':
      return `coletor(${WORDS.intake[s.on ? 0 : 1]})`;
    case 'speed':
      return `velocidade(${s.pct})`;
    case 'flower':
      return `coletar_flor(${s.n})`;
    case 'ramp':
      return `rampa(${WORDS.ramp[s.out ? 0 : 1]})`;
    case 'place':
      return `colocar(${WORDS.place[s.nectar ? 0 : 1]})`;
    case 'pass':
      return 'passar()';
    case 'wheels':
      return `rodas(${WORDS.wheels[s.tank ? 0 : 1]})`;
    case 'human':
      return 'pedir_nectar()';
    case 'repeat':
      return `repetir(${s.n})`;
    case 'end':
      return 'fim';
  }
}

export function formatProgram(steps: readonly AutoStep[]): string {
  let depth = 0;
  return steps
    .map((s) => {
      if (s.k === 'end') depth = Math.max(0, depth - 1);
      const line = '  '.repeat(depth) + formatStep(s);
      if (s.k === 'repeat') depth++;
      return line;
    })
    .join('\n');
}

export interface ParseResult {
  steps: AutoStep[];
  errors: AutoError[];
}

/** decimal point or comma is NOT accepted as a decimal comma: the comma separates arguments */
const NUMBER = /^[+-]?(\d+(\.\d+)?|\.\d+)$/;

function parseLine(raw: string): AutoStep | string {
  const text = raw.trim();
  if (text.startsWith('#')) return { k: 'comment', text: text.slice(1).trim() };
  const m = /^([a-zA-Z_]+)\s*(?:\((.*)\))?\s*;?$/.exec(text);
  if (!m) return `Não entendi “${text}”. Um comando é escrito como atirar() ou esperar(2).`;
  const verb = m[1].toLowerCase();
  const kind = KIND_OF.get(verb);
  if (GONE[verb]) return `“${verb}” não existe mais. ${GONE[verb]}`;
  if (!kind) return `“${m[1]}” não é um comando.`;
  const def = AUTO_VERBS[kind];
  if (m[2] === undefined && kind !== 'end') return `Faltam os parênteses: ${def.verb}(${def.args}).`;
  const inner = (m[2] ?? '').trim();
  const args = inner === '' ? [] : inner.split(',').map((a) => a.trim());
  if (args.length < def.min || args.length > def.max) {
    return def.max === 0 ? `${def.verb} não recebe valores.` : `Use ${def.verb}(${def.args}).`;
  }
  if (kind === 'intake' || kind === 'ramp' || kind === 'place' || kind === 'wheels') {
    const w = (WORDS[kind] as readonly string[]).indexOf(args[0].toLowerCase());
    if (w < 0) return `Use ${def.verb}(${WORDS[kind][0]}) ou ${def.verb}(${WORDS[kind][1]}).`;
    const yes = w === 0;
    if (kind === 'intake') return { k: kind, on: yes };
    if (kind === 'ramp') return { k: kind, out: yes };
    if (kind === 'place') return { k: kind, nectar: yes };
    return { k: kind, tank: yes };
  }
  const bad = args.find((a) => !NUMBER.test(a));
  if (bad !== undefined) return `“${bad}” não é um número.`;
  const n = args.map(Number);
  const range = (v: number, lo: number, hi: number, what: string): string | null =>
    v < lo || v > hi ? `${what} vai de ${lo} a ${hi}.` : null;
  const whole = (v: number, what: string): string | null => (Number.isInteger(v) ? null : `${what} precisa ser um número inteiro.`);
  let e: string | null = null;
  switch (kind) {
    case 'drive': {
      const hx = Math.floor(BB_HALF_X);
      const hy = Math.floor(BB_HALF_Y);
      e = range(n[0], -hx, hx, 'x') ?? range(n[1], -hy, hy, 'y') ?? (n.length > 2 ? range(n[2], -360, 360, 'O ângulo') : null);
      return e ?? { k: 'drive', x: round1(n[0]), y: round1(n[1]), deg: n.length > 2 ? foldDeg(n[2]) : null };
    }
    case 'turn':
      return range(n[0], -360, 360, 'O ângulo') ?? { k: 'turn', deg: foldDeg(n[0]) };
    case 'flower':
      return whole(n[0], 'A quantidade') ?? range(n[0], 1, 4, 'A quantidade') ?? { k: 'flower', n: n[0] };
    case 'wait':
      return range(n[0], 0, 30, 'O tempo') ?? { k: 'wait', s: round1(n[0]) };
    case 'speed':
      return range(n[0], 10, 100, 'A velocidade') ?? { k: 'speed', pct: Math.round(n[0]) };
    case 'repeat':
      return whole(n[0], 'O número de vezes') ?? range(n[0], 1, AUTO_MAX_REPEAT, 'O número de vezes') ?? { k: 'repeat', n: n[0] };
    case 'shoot':
      return { k: 'shoot' };
    case 'pass':
      return { k: 'pass' };
    case 'human':
      return { k: 'human' };
    case 'end':
      return { k: 'end' };
  }
}

/** TEXT → STEPS. Every line that does not parse is an error with its number; the others stay. */
export function parseProgram(code: string): ParseResult {
  const steps: AutoStep[] = [];
  const errors: AutoError[] = [];
  const open: number[] = [];
  const lines = code.slice(0, AUTO_MAX_CODE).split(/\r?\n/);
  if (code.length > AUTO_MAX_CODE) errors.push({ line: lines.length, message: `O programa passou de ${AUTO_MAX_CODE} caracteres.` });
  lines.forEach((raw, i) => {
    if (raw.trim() === '') return;
    const got = parseLine(raw);
    if (typeof got === 'string') {
      errors.push({ line: i + 1, message: got });
      return;
    }
    if (got.k === 'repeat') open.push(i + 1);
    if (got.k === 'end' && open.pop() === undefined) {
      errors.push({ line: i + 1, message: 'Este “fim” não fecha nenhum repetir.' });
      return;
    }
    if (steps.length === AUTO_MAX_STEPS) errors.push({ line: i + 1, message: `Um programa tem no máximo ${AUTO_MAX_STEPS} passos.` });
    steps.push(got);
  });
  for (const line of open) errors.push({ line, message: 'Falta o “fim” deste repetir.' });
  if (errors.length === 0 && flatten(steps).length > AUTO_MAX_FLAT) {
    errors.push({ line: 1, message: `Com as repetições o programa passa de ${AUTO_MAX_FLAT} passos.` });
  }
  errors.sort((a, b) => a.line - b.line);
  return { steps, errors };
}

/** unroll the repeats. Tolerates an unbalanced list (the block editor can hold one briefly);
 * stops one past the limit so a pathological nest cannot hang the tab. */
export function flatten(steps: readonly AutoStep[]): FlatStep[] {
  const out: FlatStep[] = [];
  const run = (from: number, to: number): void => {
    for (let i = from; i < to && out.length <= AUTO_MAX_FLAT; i++) {
      const s = steps[i];
      if (s.k === 'repeat') {
        let depth = 1;
        let j = i + 1;
        for (; j < to; j++) {
          if (steps[j].k === 'repeat') depth++;
          else if (steps[j].k === 'end' && --depth === 0) break;
        }
        for (let t = 0; t < s.n && out.length <= AUTO_MAX_FLAT; t++) run(i + 1, j);
        i = j;
      } else if (s.k !== 'comment' && s.k !== 'end') out.push({ step: s, line: i });
    }
  };
  run(0, steps.length);
  return out;
}

/**
 * A PROGRAM SAVED WHEN THE ROBOT COULD COLLECT AND PARK BY ITSELF. Parking becomes the drive it was;
 * the rest has no equal, so it stays in the program as a note and the program still runs.
 */
function withoutGone(code: string): string {
  const lz = `dirigir(${Math.round(BB_LZ.blue.x0 - 4)}, ${Math.round((BB_LZ.blue.y0 + BB_LZ.blue.y1) / 2)})`;
  return code
    .split(/\r?\n/)
    .map((l) => l.replace(/^(\s*)estacionar\s*\(\s*\)/i, `$1${lz}`).replace(/^(\s*)(coletar|estacionar_faltando)(\s*\()/i, '$1# não existe mais: $2$3'))
    .join('\n');
}

/** force stored data onto a program, or null when there is nothing usable in it */
export function coerceProgram(raw: unknown): AutoProgram | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id === '' || typeof r.code !== 'string') return null;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, AUTO_MAX_NAME) : '';
  const si = r.startIndex;
  return {
    id: r.id.slice(0, 40),
    name: name || 'Sem nome',
    code: withoutGone(r.code).slice(0, AUTO_MAX_CODE),
    startIndex: typeof si === 'number' && Number.isInteger(si) && si >= 0 && si <= 3 ? si : null,
    // absent in a program saved before starts could be placed by hand
    startPose: coerceStartPose(r.startPose),
  };
}
