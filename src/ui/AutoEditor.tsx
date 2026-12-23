import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameSettings, SoloPlan } from '../game';
import type { Alliance, RobotSpec } from '../types';
import { initPhysics3d } from '../games/biobuzz/sim3d/engine';
import {
  AUTO_MAX_CODE,
  AUTO_MAX_NAME,
  AUTO_VERBS,
  formatProgram,
  parseProgram,
  type AutoProgram,
  type AutoStep,
  type StepKind,
} from '../games/biobuzz/auto/program';
import { robotCan } from '../games/biobuzz/auto/hardware';
import { sideName, START_PLACES, startPlaceOf, startPoseOf } from '../games/biobuzz/auto/places';
import { createAutoSim, PATH_S, type AutoSimResult } from '../games/biobuzz/auto/simulate';
import type { StepEnd } from '../games/biobuzz/auto/runner';
import { AutoField, type FieldTool } from './AutoField';
import { AutoSteps, BLOCKS } from './AutoSteps';
import { autoDriverFor, withProgramStart } from './autoPlan';
import { AUTO_TEMPLATES, loadAutos, MAX_PROGRAMS, newProgramId, saveAutos, type AutoStore } from './autoStore';

/**
 * THE AUTO PROGRAM EDITOR — blocks and code over one program, and the 30 seconds it produces.
 *
 * THE TEXT IS THE PROGRAM. Blocks are a view of it: they parse the text, change one step and write
 * the text back, so the two tabs cannot disagree and there is one thing to save. A text that does
 * not parse has no blocks, and the blocks tab says so instead of dropping the broken line.
 *
 * The simulation is the match simulator itself (`createAutoSim`), run in slices.
 */

/** the four anchors programs were written from before starts had places, by index */
const START_ANCHOR = ['Parede do fundo', 'Parede do público', 'Lateral, perto do fundo', 'Lateral, perto do público'];

const END_TEXT: Record<StepEnd, string> = {
  ok: 'concluído',
  tempo: 'não conseguiu terminar',
  vazio: 'nada para fazer',
  ausente: 'o robô não tem esse mecanismo',
  interrompido: 'interrompido',
};

/** the commands list, like the blocks, names only the mechanisms this robot has */
const helpFor = (spec: RobotSpec, k: StepKind): boolean => robotCan(spec, k === 'place' ? { k, nectar: false } : ({ k } as AutoStep));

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
  const [tool, setTool] = useState<FieldTool>('path');
  const [selected, setSelected] = useState<number | null>(null);
  const [refused, setRefused] = useState(false);
  /** the playback of a finished simulation: which point of its path, and whether it is running */
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);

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
    setPlaying(false);
    setFrame(0);
    setRefused(false);
  };
  const patch = (p: Partial<AutoProgram>): void => {
    if (!prog) return;
    if (p.code !== undefined || p.startIndex !== undefined || p.startPose !== undefined) stale();
    commit({ ...store, programs: store.programs.map((q) => (q.id === prog.id ? { ...q, ...p } : q)) });
  };
  const select = (next: string | null): void => {
    stale();
    setConfirmDelete(false);
    setSelected(null);
    setId(next);
  };
  const add = (from: Omit<AutoProgram, 'id'>): void => {
    const p: AutoProgram = { ...from, id: newProgramId(), name: from.name.slice(0, AUTO_MAX_NAME) };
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
  /** write steps back as text, if they are still a program: one past the limits is refused */
  const write = (steps: AutoStep[], next: number | null = selected): boolean => {
    const code = formatProgram(steps);
    if (parseProgram(code).errors.length > 0) {
      setRefused(true);
      return false;
    }
    patch({ code });
    setSelected(next);
    return true;
  };

  // no start of its own: the one the robot is configured with, custom pose included
  const { startIndex, startPose } = prog ? withProgramStart(settings, prog) : settings;
  const startValue = !prog ? '' : prog.startPose ? (startPlaceOf(settings.spec, startPoseOf(settings.spec, prog.startPose))?.id ?? 'custom') : prog.startIndex === null ? 'robot' : `anchor-${prog.startIndex}`;

  // ── the playback ──────────────────────────────────────────────────────────
  const lastFrame = result ? result.path.length - 1 : 0;
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setFrame((f) => Math.min(lastFrame, f + 1)), PATH_S * 1000);
    return () => clearInterval(t);
  }, [playing, lastFrame]);
  useEffect(() => {
    if (playing && frame >= lastFrame) setPlaying(false);
  }, [playing, frame, lastFrame]);
  const time = frame * PATH_S;
  const active = result && (frame > 0 || playing) ? (result.log.find((l) => l.t1 > l.t0 && time >= l.t0 && time < l.t1)?.line ?? null) : null;
  /** picking a block after a simulation shows the robot where that block left it */
  const pick = (i: number | null): void => {
    setSelected(i);
    const l = i === null ? undefined : result?.log.find((q) => q.line === i);
    if (!l) return;
    setPlaying(false);
    setTool('path');
    setFrame(Math.min(lastFrame, Math.round(l.t1 / PATH_S)));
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
      setTool('path');
      setFrame(0);
      setPlaying(true);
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
    onPlay({ settings: { ...settings, mode: 'match', alliance, startIndex, startPose: startPose ?? null }, plan: { autoDriver } });
  };

  return (
    <>
      <h1 className="ds-h1">Programar o autônomo</h1>
      <p className="ds-sub">
        O robô faz exatamente os passos do programa nos 30 segundos do AUTO: não desvia, não busca elementos e atira
        de onde estiver, mesmo que erre.
      </p>

      <section className="ds-panel">
        <div className="ds-panel-h">
          <h2 className="ds-panel-title">Programas</h2>
          <span className="ds-field-row">
            <button className="ds-btn ghost small" disabled={!prog || store.programs.length >= MAX_PROGRAMS} onClick={() => prog && add({ ...prog, name: `${prog.name} (cópia)` })}>
              Duplicar
            </button>
            <select
              className="ds-select"
              aria-label="Novo programa"
              value=""
              disabled={store.programs.length >= MAX_PROGRAMS}
              onChange={(e) => {
                const t = AUTO_TEMPLATES[Number(e.target.value)];
                if (t) add(t);
              }}
            >
              <option value="" disabled>
                Novo programa…
              </option>
              {AUTO_TEMPLATES.map((t, i) => (
                <option key={t.name} value={i}>
                  {t.name}
                </option>
              ))}
            </select>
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
                  <select
                    className="ds-select"
                    value={startValue}
                    onChange={(e) => {
                      const v = e.target.value;
                      const place = START_PLACES.find((p) => p.id === v);
                      if (v === 'robot') patch({ startIndex: null, startPose: null });
                      else if (place) patch({ startIndex: null, startPose: startPoseOf(settings.spec, place.pose) });
                      setTool('start');
                    }}
                  >
                    <option value="robot">A configurada no robô</option>
                    {START_PLACES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {sideName(p.name, alliance)}
                      </option>
                    ))}
                    {startValue.startsWith('anchor-') && <option value={startValue}>{sideName(START_ANCHOR[prog.startIndex ?? 0], alliance)}</option>}
                    <option value="custom">Personalizada (arraste no campo)</option>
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
                    onChange={(e) => {
                      setSelected(null);
                      patch({ code: e.target.value });
                    }}
                  />
                  <details>
                    <summary>Comandos</summary>
                    <ul className="ds-auto-help">
                      {Object.entries(AUTO_VERBS).filter(([k]) => helpFor(settings.spec, k as StepKind)).map(([k, v]) => (
                        <li key={k}>
                          <code>{k === 'end' ? v.verb : `${v.verb}(${v.args})`}</code> {BLOCKS[k as keyof typeof BLOCKS].label}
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
                  <AutoSteps steps={parsed.steps} spec={settings.spec} alliance={alliance} selected={selected} active={active} onSelect={pick} onSteps={write} />
                  {refused && <p className="ds-hint err">Não coube: o programa passaria do limite de passos.</p>}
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
              <AutoField
                settings={settings}
                alliance={alliance}
                startIndex={startIndex}
                startPose={startPose ?? null}
                steps={parsed.steps}
                editable={ok}
                selected={selected}
                tool={tool}
                onTool={setTool}
                onSelect={setSelected}
                onSteps={write}
                onStart={(p) => patch({ startIndex: null, startPose: p })}
                result={result}
                frame={frame}
              />
              {result && (
                <div className="ds-field-row">
                  <button
                    className="ds-btn small"
                    onClick={() => {
                      if (frame >= lastFrame) setFrame(0);
                      setTool('path');
                      setPlaying(!playing);
                    }}
                  >
                    {playing ? 'Pausar' : 'Rever'}
                  </button>
                  <input
                    className="ds-auto-scrub"
                    type="range"
                    min={0}
                    max={lastFrame}
                    value={frame}
                    aria-label="Momento do AUTO"
                    onChange={(e) => {
                      setPlaying(false);
                      setTool('path');
                      setFrame(Number(e.target.value));
                    }}
                  />
                  <span className="ds-hint">{time.toFixed(1)} s</span>
                </div>
              )}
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
                {l.t0.toFixed(1)} s a {l.t1.toFixed(1)} s: {s && s.k !== 'comment' ? BLOCKS[s.k].label : ''}, {END_TEXT[l.end]}
              </li>
            );
          })}
        </ol>
      </details>
    </>
  );
}
