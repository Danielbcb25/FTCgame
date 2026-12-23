import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameSettings, SoloPlan } from '../game';
import type { Alliance, World } from '../types';
import { DEFAULT_ASSISTS } from '../sim/spawn';
import { BB_HALF_X, BB_HALF_Y, BB_START_POSES, BB_VIEW_MARGIN, bbAnchorName } from '../games/biobuzz/config';
import { BIOBUZZ_SIM } from '../games/biobuzz/sim';
import { initPhysics3d } from '../games/biobuzz/sim3d/engine';
import { drawBiobuzzField } from '../games/biobuzz/drawField';
import { drawBiobuzzRobot } from '../games/biobuzz/drawRobot';
import {
  AUTO_MAX_CODE,
  AUTO_MAX_NAME,
  AUTO_MAX_REPEAT,
  AUTO_VERBS,
  formatProgram,
  parseProgram,
  type AutoProgram,
  type AutoStep,
  type StepKind,
} from '../games/biobuzz/auto/program';
import { createAutoSim, type AutoSimResult } from '../games/biobuzz/auto/simulate';
import type { StepEnd } from '../games/biobuzz/auto/runner';
import { autoDriverFor } from './autoPlan';
import { loadAutos, MAX_PROGRAMS, newProgramId, saveAutos, type AutoStore } from './autoStore';

/**
 * THE AUTO PROGRAM EDITOR — blocks and code over one program, and the 30 seconds it produces.
 *
 * THE TEXT IS THE PROGRAM. Blocks are a view of it: they parse the text, change one step and write
 * the text back, so the two tabs cannot disagree and there is one thing to save. A text that does
 * not parse has no blocks, and the blocks tab says so instead of dropping the broken line.
 *
 * The simulation is the match simulator itself (`createAutoSim`), run in slices.
 */

const SPAN = (Math.max(BB_HALF_X, BB_HALF_Y) + BB_VIEW_MARGIN) * 2;
const CANVAS = 420;

const LABEL: Record<Exclude<StepKind, 'comment'>, string> = {
  drive: 'Dirigir até',
  turn: 'Girar para',
  collect: 'Coletar até ter',
  shoot: 'Atirar tudo na HIVE',
  wait: 'Esperar',
  intake: 'Coletor',
  speed: 'Velocidade',
  park: 'Estacionar',
  parkAt: 'Estacionar quando faltarem',
  repeat: 'Repetir',
  end: 'Fim do repetir',
};

const ADD: { k: Exclude<StepKind, 'comment' | 'end'>; make: AutoStep[] }[] = [
  { k: 'drive', make: [{ k: 'drive', x: 36, y: 0, deg: null }] },
  { k: 'turn', make: [{ k: 'turn', deg: 180 }] },
  { k: 'collect', make: [{ k: 'collect', n: 4 }] },
  { k: 'shoot', make: [{ k: 'shoot' }] },
  { k: 'park', make: [{ k: 'park' }] },
  { k: 'parkAt', make: [{ k: 'parkAt', s: 5 }] },
  { k: 'repeat', make: [{ k: 'repeat', n: 2 }, { k: 'end' }] },
  { k: 'wait', make: [{ k: 'wait', s: 1 }] },
  { k: 'speed', make: [{ k: 'speed', pct: 60 }] },
  { k: 'intake', make: [{ k: 'intake', on: true }] },
];

const END_TEXT: Record<StepEnd, string> = {
  ok: 'concluído',
  tempo: 'passou do tempo limite',
  vazio: 'nada para fazer',
  interrompido: 'interrompido',
};

/** a number field that lets a half-typed value ("-", "") exist, and commits only a legal one */
function NumBox({ value, min, max, step = 1, label, onChange }: { value: number; min: number; max: number; step?: number; label: string; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const legal = (t: string): boolean => t.trim() !== '' && Number.isFinite(Number(t)) && Number(t) >= min && Number(t) <= max && (step % 1 !== 0 || Number.isInteger(Number(t)));
  return (
    <input
      className="ds-input ds-auto-num"
      type="number"
      value={text}
      min={min}
      max={max}
      step={step}
      aria-label={label}
      aria-invalid={!legal(text)}
      onChange={(e) => {
        setText(e.target.value);
        if (legal(e.target.value)) onChange(Number(e.target.value));
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

function StepFields({ step, set }: { step: AutoStep; set: (s: AutoStep) => void }) {
  switch (step.k) {
    case 'drive':
      return (
        <>
          <span>x</span>
          <NumBox label="x em polegadas" value={step.x} min={-Math.floor(BB_HALF_X)} max={Math.floor(BB_HALF_X)} step={0.5} onChange={(x) => set({ ...step, x })} />
          <span>y</span>
          <NumBox label="y em polegadas" value={step.y} min={-Math.floor(BB_HALF_Y)} max={Math.floor(BB_HALF_Y)} step={0.5} onChange={(y) => set({ ...step, y })} />
          <label className="ds-checkline">
            <input type="checkbox" checked={step.deg !== null} onChange={(e) => set({ ...step, deg: e.target.checked ? 0 : null })} />
            ângulo
          </label>
          {step.deg !== null && <NumBox label="ângulo em graus" value={step.deg} min={-360} max={360} step={0.5} onChange={(deg) => set({ ...step, deg })} />}
        </>
      );
    case 'turn':
      return (
        <>
          <NumBox label="ângulo em graus" value={step.deg} min={-360} max={360} step={0.5} onChange={(deg) => set({ ...step, deg })} />
          <span>graus</span>
        </>
      );
    case 'collect':
      return (
        <>
          <NumBox label="quantidade no robô" value={step.n} min={1} max={4} onChange={(n) => set({ ...step, n })} />
          <span>no robô</span>
        </>
      );
    case 'wait':
    case 'parkAt':
      return (
        <>
          <NumBox label="segundos" value={step.s} min={step.k === 'wait' ? 0 : 1} max={step.k === 'wait' ? 30 : 29} step={0.5} onChange={(s) => set({ ...step, s })} />
          <span>s</span>
        </>
      );
    case 'speed':
      return (
        <>
          <NumBox label="porcentagem" value={step.pct} min={10} max={100} onChange={(pct) => set({ ...step, pct })} />
          <span>%</span>
        </>
      );
    case 'repeat':
      return (
        <>
          <NumBox label="vezes" value={step.n} min={1} max={AUTO_MAX_REPEAT} onChange={(n) => set({ ...step, n })} />
          <span>vezes</span>
        </>
      );
    case 'intake':
      return (
        <select className="ds-select" aria-label="estado do coletor" value={step.on ? 'on' : 'off'} onChange={(e) => set({ ...step, on: e.target.value === 'on' })}>
          <option value="on">ligado</option>
          <option value="off">desligado</option>
        </select>
      );
    default:
      return null;
  }
}

/** the `end` that closes the `repeat` at `i`, or the `repeat` an `end` at `i` closes */
function pairOf(steps: readonly AutoStep[], i: number): number {
  const dir = steps[i].k === 'repeat' ? 1 : -1;
  let depth = 0;
  for (let j = i; j >= 0 && j < steps.length; j += dir) {
    if (steps[j].k === 'repeat') depth += dir;
    if (steps[j].k === 'end') depth -= dir;
    if (depth === 0) return j;
  }
  return -1;
}

export function AutoEditor({
  settings,
  onPlay,
}: {
  settings: GameSettings;
  onPlay: (run: { settings: GameSettings; plan: SoloPlan }) => void;
}) {
  const [store, setStore] = useState<AutoStore>(loadAutos);
  const [saveFailed, setSaveFailed] = useState(false);
  const [id, setId] = useState<string | null>(() => store.practiceId ?? store.programs[0]?.id ?? null);
  const [tab, setTab] = useState<'blocks' | 'code'>('blocks');
  const [alliance, setAlliance] = useState<Alliance>(settings.alliance);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [result, setResult] = useState<AutoSimResult | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const prog = store.programs.find((p) => p.id === id) ?? null;
  const parsed = useMemo(() => parseProgram(prog?.code ?? ''), [prog?.code]);
  const ok = parsed.errors.length === 0;

  const commit = (next: AutoStore): void => {
    setStore(next);
    setSaveFailed(!saveAutos(next));
  };
  /** what was simulated is no longer what is on screen */
  const stale = (): void => {
    runId.current++;
    setProgress(null);
    setResult(null);
    setError(null);
  };
  const patch = (p: Partial<AutoProgram>): void => {
    if (!prog) return;
    if (p.code !== undefined || p.startIndex !== undefined) stale();
    commit({ ...store, programs: store.programs.map((q) => (q.id === prog.id ? { ...q, ...p } : q)) });
  };
  const select = (next: string | null): void => {
    stale();
    setConfirmDelete(false);
    setId(next);
  };
  const add = (from: AutoProgram | null): void => {
    const p: AutoProgram = {
      id: newProgramId(),
      name: (from ? `${from.name} (cópia)` : `Programa ${store.programs.length + 1}`).slice(0, AUTO_MAX_NAME),
      code: from?.code ?? 'atirar()\nestacionar()',
      startIndex: from ? from.startIndex : 0,
    };
    commit({ ...store, programs: [...store.programs, p] });
    select(p.id);
  };
  const remove = (): void => {
    if (!prog) return;
    const programs = store.programs.filter((p) => p.id !== prog.id);
    commit({ programs, practiceId: store.practiceId === prog.id ? null : store.practiceId });
    select(programs[0]?.id ?? null);
  };

  // ── blocks ────────────────────────────────────────────────────────────────
  /** write steps back as text, if they are still a program: a move that would tear a repeat is refused */
  const write = (steps: AutoStep[]): boolean => {
    const code = formatProgram(steps);
    if (parseProgram(code).errors.length > 0) return false;
    patch({ code });
    return true;
  };
  const swapped = (i: number, d: 1 | -1): AutoStep[] | null => {
    const s = [...parsed.steps];
    if (i + d < 0 || i + d >= s.length) return null;
    [s[i], s[i + d]] = [s[i + d], s[i]];
    return parseProgram(formatProgram(s)).errors.length === 0 ? s : null;
  };
  const removeStep = (i: number): void => {
    const k = parsed.steps[i].k;
    const pair = k === 'repeat' || k === 'end' ? pairOf(parsed.steps, i) : i;
    write(parsed.steps.filter((_, j) => j !== i && j !== pair));
  };

  // ── the field ─────────────────────────────────────────────────────────────
  // no anchor of its own: the start the robot is configured with, custom pose included
  const startIndex = prog?.startIndex ?? settings.startIndex;
  const startPose = prog && prog.startIndex === null ? settings.startPose : null;
  const world: World = useMemo(
    () => BIOBUZZ_SIM.createWorld('match', 1, [{ id: 0, alliance, spec: settings.spec, assists: DEFAULT_ASSISTS, startIndex, startPose: startPose ?? undefined }]),
    [alliance, settings.spec, startIndex, startPose],
  );
  const flip = alliance === 'red' ? -1 : 1;
  const waypoints = useMemo(() => parsed.steps.flatMap((s) => (s.k === 'drive' ? [{ x: s.x, y: s.y }] : [])), [parsed.steps]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = CANVAS * dpr;
    canvas.height = CANVAS * dpr;
    ctx.scale(dpr, dpr);
    const s = CANVAS / SPAN;
    ctx.translate(CANVAS / 2, CANVAS / 2);
    ctx.scale(s, -s);
    drawBiobuzzField(ctx, world);
    const r = world.robots[0];
    drawBiobuzzRobot(ctx, r, false, [], { x: 0, y: 1 }, world);
    // the field is hardcoded dark in both themes, so these are too
    if (result) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      result.path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      const last = result.path[result.path.length - 1];
      if (last) {
        ctx.beginPath();
        ctx.arc(last.x, last.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd166';
        ctx.fill();
      }
    }
    waypoints.forEach((w, i) => {
      const x = w.x * flip;
      const y = w.y * flip;
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = '#0d1720';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, -1);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 4.6px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), 0, 0.3);
      ctx.restore();
    });
  }, [world, result, waypoints, flip]);

  /** a click on the field adds a DRIVE to that point */
  const addPoint = (e: React.MouseEvent): void => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || !ok || !prog) return;
    const at = (v: number, half: number): number => Math.max(-Math.floor(half), Math.min(Math.floor(half), Math.round(v * flip)));
    const x = at(((e.clientX - rect.left) / rect.width - 0.5) * SPAN, BB_HALF_X);
    const y = at(-((e.clientY - rect.top) / rect.height - 0.5) * SPAN, BB_HALF_Y);
    write([...parsed.steps, { k: 'drive', x, y, deg: null }]);
  };

  // ── the simulation ────────────────────────────────────────────────────────
  useEffect(() => () => void runId.current++, []);
  const simulate = async (): Promise<void> => {
    if (!prog || !ok) return;
    stale();
    const mine = runId.current;
    setProgress(0);
    try {
      let physics: '2d' | '3d' = settings.practicePhysics ?? '3d';
      if (physics === '3d') {
        try {
          await initPhysics3d();
        } catch {
          physics = '2d'; // the same fallback Solo practice has when the 3D chunk will not load
        }
      }
      const sim = createAutoSim({
        steps: parsed.steps,
        spec: settings.spec,
        assists: settings.assists,
        alliance,
        startIndex,
        startPose,
        seed: 1,
        physics,
      });
      for (;;) {
        await new Promise((r) => setTimeout(r, 0));
        if (runId.current !== mine) return;
        const until = performance.now() + 24;
        let done = false;
        while (!done && performance.now() < until) done = sim.advance(4);
        setProgress(sim.progress);
        if (done) break;
      }
      setResult(sim.result());
      setProgress(null);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('AUTO simulation failed', err);
      if (runId.current !== mine) return;
      setProgress(null);
      setError('Não foi possível simular. Recarregue a página e tente de novo.');
    }
  };

  const drive = (): void => {
    const autoDriver = autoDriverFor(prog);
    if (!prog || !autoDriver) return;
    onPlay({ settings: { ...settings, mode: 'match', alliance, startIndex, startPose }, plan: { autoDriver } });
  };

  return (
    <>
      <h1 className="ds-h1">Programar o autônomo</h1>
      <p className="ds-sub">
        O robô executa o programa sozinho nos 30 segundos do AUTO, com a física e as regras da partida.
      </p>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Programas</h2>
          <span className="ds-field-row">
            <button className="ds-btn ghost small" disabled={!prog || store.programs.length >= MAX_PROGRAMS} onClick={() => add(prog)}>
              Duplicar
            </button>
            <button className="ds-btn small" disabled={store.programs.length >= MAX_PROGRAMS} onClick={() => add(null)}>
              Novo programa
            </button>
          </span>
        </div>
        <div className="ds-panel-body stack">
          {prog ? (
            <>
              <div className="ds-fields">
                <label className="ds-field">
                  <span className="cap">Programa</span>
                  <select className="ds-select" value={prog.id} onChange={(e) => select(e.target.value)}>
                    {store.programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name || 'Sem nome'}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ds-field">
                  <span className="cap">Nome</span>
                  <input className="ds-input" value={prog.name} maxLength={AUTO_MAX_NAME} onChange={(e) => patch({ name: e.target.value })} />
                </label>
                <label className="ds-field">
                  <span className="cap">Posição inicial</span>
                  <select className="ds-select" value={prog.startIndex ?? ''} onChange={(e) => patch({ startIndex: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">A configurada no robô</option>
                    {BB_START_POSES.map((p, i) => (
                      <option key={p.name} value={i}>
                        {bbAnchorName(i, alliance)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="ds-field-row">
                <label className="ds-checkline grow">
                  <input
                    type="checkbox"
                    checked={store.practiceId === prog.id}
                    onChange={(e) => commit({ ...store, practiceId: e.target.checked ? prog.id : null })}
                  />
                  Usar no AUTO do Solo practice
                </label>
                {confirmDelete ? (
                  <>
                    <button className="ds-btn ghost small" onClick={() => setConfirmDelete(false)}>
                      Manter
                    </button>
                    <button className="ds-btn danger small" onClick={remove}>
                      Excluir “{prog.name || 'Sem nome'}”
                    </button>
                  </>
                ) : (
                  <button className="ds-btn ghost small" onClick={() => setConfirmDelete(true)}>
                    Excluir…
                  </button>
                )}
              </div>
              {saveFailed && <p className="ds-hint err">Não foi possível salvar neste navegador. Copie o código antes de sair.</p>}
            </>
          ) : (
            <div className="ds-empty">
              <p className="big">Nenhum programa</p>
              <p>Crie um programa novo para começar.</p>
            </div>
          )}
        </div>
      </section>

      {prog && (
        <div className="ds-auto">
          <section className="ds-panel">
            <div className="ds-panel-h">
              <h2 className="ds-panel-title">Passos</h2>
              <div className="ds-segs" role="group" aria-label="Editar como">
                {(['blocks', 'code'] as const).map((t) => (
                  <button key={t} className={`ds-seg${tab === t ? ' on' : ''}`} aria-pressed={tab === t} onClick={() => setTab(t)}>
                    {t === 'blocks' ? 'Blocos' : 'Código'}
                  </button>
                ))}
              </div>
            </div>
            <div className="ds-panel-body stack">
              {tab === 'code' ? (
                <>
                  <textarea
                    className="ds-input ds-auto-code"
                    aria-label="Código do programa"
                    spellCheck={false}
                    rows={14}
                    maxLength={AUTO_MAX_CODE}
                    value={prog.code}
                    onChange={(e) => patch({ code: e.target.value })}
                  />
                  <details>
                    <summary>Comandos</summary>
                    <ul className="ds-auto-help">
                      {Object.entries(AUTO_VERBS).map(([k, v]) => (
                        <li key={k}>
                          <code>{k === 'end' ? v.verb : `${v.verb}(${v.args})`}</code> {LABEL[k as keyof typeof LABEL]}
                        </li>
                      ))}
                      <li>
                        <code># texto</code> Comentário
                      </li>
                    </ul>
                  </details>
                </>
              ) : ok ? (
                <>
                  {parsed.steps.length === 0 && (
                    <div className="ds-empty">
                      <p className="big">Programa vazio</p>
                      <p>Adicione um passo abaixo ou clique no campo.</p>
                    </div>
                  )}
                  <ol className="ds-auto-steps">
                    {parsed.steps.map((s, i) => {
                      let depth = 0;
                      for (let j = 0; j < i; j++) depth += parsed.steps[j].k === 'repeat' ? 1 : parsed.steps[j].k === 'end' ? -1 : 0;
                      if (s.k === 'end') depth--;
                      const name = s.k === 'comment' ? `# ${s.text}` : LABEL[s.k];
                      return (
                        <li key={i} className={`ds-auto-step${depth > 0 ? ' in' : ''}`}>
                          <span className="ds-auto-step-main">
                            <b>{name}</b>
                            <StepFields step={s} set={(n) => write(parsed.steps.map((q, j) => (j === i ? n : q)))} />
                          </span>
                          <span className="ds-auto-step-acts">
                            <button className="ds-btn ghost small" aria-label={`Subir: ${name}`} disabled={!swapped(i, -1)} onClick={() => write(swapped(i, -1)!)}>
                              ↑
                            </button>
                            <button className="ds-btn ghost small" aria-label={`Descer: ${name}`} disabled={!swapped(i, 1)} onClick={() => write(swapped(i, 1)!)}>
                              ↓
                            </button>
                            <button className="ds-btn ghost small" aria-label={`Remover: ${name}`} onClick={() => removeStep(i)}>
                              ×
                            </button>
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                  <div className="ds-field-row" role="group" aria-label="Adicionar passo">
                    {ADD.map((a) => (
                      <button key={a.k} className="ds-btn ghost small" onClick={() => write([...parsed.steps, ...a.make])}>
                        + {LABEL[a.k]}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="ds-empty">
                  <p className="big">O código tem erros</p>
                  <p>Corrija-os na aba Código para voltar aos blocos.</p>
                </div>
              )}
              {parsed.errors.length > 0 && (
                <ul className="ds-auto-errors" role="status">
                  {parsed.errors.slice(0, 6).map((e, i) => (
                    <li key={i}>
                      Linha {e.line}: {e.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="ds-panel">
            <div className="ds-panel-h">
              <h2 className="ds-panel-title">Campo</h2>
              <div className="ds-segs" role="group" aria-label="Aliança">
                {(['blue', 'red'] as const).map((a) => (
                  <button
                    key={a}
                    className={`ds-seg${alliance === a ? ' on' : ''}`}
                    aria-pressed={alliance === a}
                    onClick={() => {
                      stale();
                      setAlliance(a);
                    }}
                  >
                    {a === 'blue' ? 'Azul' : 'Vermelha'}
                  </button>
                ))}
              </div>
            </div>
            <div className="ds-panel-body stack">
              <canvas ref={canvasRef} className="ds-startpos-canvas ds-auto-field" onClick={addPoint} role="img" aria-label="Campo com o caminho do robô. Um clique adiciona um passo Dirigir até." />
              <p className="ds-hint">
                Clique no campo para adicionar um ponto. As coordenadas são as da aliança azul; na vermelha o programa roda girado em 180°.
              </p>
              <div className="ds-field-row">
                <span className="grow ds-hint" role="status">
                  {error ?? (progress !== null ? `Simulando… ${Math.round(progress * 100)}%` : '')}
                </span>
                <button className="ds-btn ghost" disabled={!ok} onClick={drive}>
                  Testar em partida
                </button>
                {progress !== null ? (
                  <button className="ds-btn" onClick={stale}>
                    Cancelar
                  </button>
                ) : (
                  <button className="ds-btn primary" disabled={!ok} onClick={() => void simulate()}>
                    Simular
                  </button>
                )}
              </div>
              {result && <SimReport r={result} steps={parsed.steps} />}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function SimReport({ r, steps }: { r: AutoSimResult; steps: readonly AutoStep[] }) {
  const rows: [string, number][] = [
    ['LEAVE', r.leave],
    ['PARK', r.park],
    [`TIP da HIVE (${r.tips})`, r.tipPts],
  ];
  return (
    <>
      <div className="ds-table-scroll">
        <table className="ds-table">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="num">{v}</td>
              </tr>
            ))}
            <tr>
              <td>
                <b>Pontos no AUTO</b>
              </td>
              <td className="sc">{r.total}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="ds-hint">
        Sobraram {r.inCell} na célula de cima da HIVE e {r.hopper} no robô para o TELEOP.
      </p>
      {r.foulPts > 0 && <p className="ds-hint err">As faltas deram {r.foulPts} pontos ao adversário.</p>}
      {r.calls.length > 0 && (
        <ul className="ds-auto-errors">
          {r.calls.slice(0, 5).map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      )}
      <details>
        <summary>Passo a passo</summary>
        <ol className="ds-auto-help">
          {r.log.map((l, i) => {
            const s = steps[l.line];
            return (
              <li key={i}>
                {l.t0.toFixed(1)} s a {l.t1.toFixed(1)} s: {s && s.k !== 'comment' ? LABEL[s.k] : ''}, {END_TEXT[l.end]}
              </li>
            );
          })}
        </ol>
      </details>
    </>
  );
}
