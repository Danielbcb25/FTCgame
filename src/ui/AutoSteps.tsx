import { useEffect, useMemo, useRef, useState } from 'react';
import type { Alliance, RobotSpec } from '../types';
import { BB_HALF_X, BB_HALF_Y } from '../games/biobuzz/config';
import { AUTO_MAX_REPEAT, type AutoStep, type StepKind } from '../games/biobuzz/auto/program';
import { depths, duplicateBlock, gapAfter, insertAt, moveBlock, nudgeBlock, removeBlock } from '../games/biobuzz/auto/edit';
import { robotCan } from '../games/biobuzz/auto/hardware';
import { arrowOf, DIRECTIONS, placeAt, placesFor, sideName, type AutoPlace } from '../games/biobuzz/auto/places';

/**
 * THE BLOCKS — a program as a list of cards that read as sentences.
 *
 * Pure view: every change goes out through `onSteps` as a whole new list (`auto/edit.ts` does the
 * list work) and comes back as props. The palette puts a block AFTER the selected one, or inside
 * it when it is a repeat, so building in the middle needs no moving afterwards. It offers only what
 * this robot has: a block for a mechanism appears when the mechanism does.
 */

type Kind = Exclude<StepKind, 'comment'>;
type Group = 'move' | 'item' | 'mech' | 'flow';

/** what a block says on its card, on its palette button, and which family colours it */
export const BLOCKS: Record<Kind, { label: string; hint: string; icon: string; group: Group }> = {
  drive: { label: 'Dirigir até', hint: 'Vai a um ponto do campo', icon: '➜', group: 'move' },
  turn: { label: 'Girar para', hint: 'Gira sem sair do lugar', icon: '↻', group: 'move' },
  speed: { label: 'Velocidade', hint: 'Vale para os passos seguintes', icon: '»', group: 'move' },
  shoot: { label: 'Atirar tudo na HIVE', hint: 'De onde está, na célula deste lado', icon: '◎', group: 'item' },
  intake: { label: 'Coletor', hint: 'Ligado, pega o que estiver no caminho', icon: '⌵', group: 'item' },
  flower: { label: 'Coletar da FLOWER', hint: 'Encoste nela antes', icon: '✿', group: 'mech' },
  ramp: { label: 'Rampa', hint: 'Aberta, alcança a FLOWER', icon: '◣', group: 'mech' },
  place: { label: 'Colocar na FLOWER', hint: 'Um elemento por vez, com o Box Tube', icon: '⤒', group: 'mech' },
  pass: { label: 'Passar ao parceiro', hint: 'Lança tudo para a sua LOADING ZONE', icon: '⇥', group: 'mech' },
  wheels: { label: 'Rodas', hint: 'Troca o jogo de rodas', icon: '⊚', group: 'mech' },
  human: { label: 'Pedir NECTAR', hint: 'O human player entrega um, se houver direito', icon: '✋', group: 'mech' },
  repeat: { label: 'Repetir', hint: 'Faz de novo os passos de dentro', icon: '⟳', group: 'flow' },
  wait: { label: 'Esperar', hint: 'Fica parado um tempo', icon: '…', group: 'flow' },
  end: { label: 'Fim do repetir', hint: '', icon: '⟲', group: 'flow' },
};

const PALETTE: { group: Group; name: string; add: { k: Kind; make: AutoStep[] }[] }[] = [
  {
    group: 'move',
    name: 'Mover',
    add: [
      { k: 'drive', make: [{ k: 'drive', x: 40, y: 25, deg: null }] },
      { k: 'turn', make: [{ k: 'turn', deg: 180 }] },
      { k: 'speed', make: [{ k: 'speed', pct: 60 }] },
    ],
  },
  {
    group: 'item',
    name: 'Elementos',
    add: [
      { k: 'shoot', make: [{ k: 'shoot' }] },
      { k: 'intake', make: [{ k: 'intake', on: true }] },
    ],
  },
  {
    group: 'mech',
    name: 'Mecanismos do seu robô',
    add: [
      { k: 'flower', make: [{ k: 'flower', n: 4 }] },
      { k: 'ramp', make: [{ k: 'ramp', out: true }] },
      { k: 'place', make: [{ k: 'place', nectar: false }] },
      { k: 'pass', make: [{ k: 'pass' }] },
      { k: 'wheels', make: [{ k: 'wheels', tank: true }] },
      { k: 'human', make: [{ k: 'human' }] },
    ],
  },
  {
    group: 'flow',
    name: 'Controle',
    add: [
      { k: 'repeat', make: [{ k: 'repeat', n: 2 }, { k: 'end' }] },
      { k: 'wait', make: [{ k: 'wait', s: 1 }] },
    ],
  },
];

/** a number field that lets a half-typed value ("-", "") exist, and commits only a legal one */
export function NumBox({ value, min, max, step = 1, label, onChange }: { value: number; min: number; max: number; step?: number; label: string; onChange: (v: number) => void }) {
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

/** a heading picked as an arrow on the field; any other angle keeps a number beside it */
export function DirectionPick({ deg, alliance, free, label, onChange }: { deg: number | null; alliance: Alliance; free: boolean; label: string; onChange: (deg: number | null) => void }) {
  const known = deg === null || DIRECTIONS.some((d) => d.deg === deg);
  return (
    <>
      <select
        className="ds-select"
        aria-label={label}
        value={deg === null ? 'free' : known ? String(deg) : 'other'}
        onChange={(e) => onChange(e.target.value === 'free' ? null : e.target.value === 'other' ? 30 : Number(e.target.value))}
      >
        {free && <option value="free">qualquer lado</option>}
        {DIRECTIONS.map((d) => (
          <option key={d.deg} value={d.deg}>
            {arrowOf(d.deg, alliance)} {d.deg}°
          </option>
        ))}
        <option value="other">outro ângulo</option>
      </select>
      {!known && <NumBox label="ângulo em graus" value={deg!} min={-360} max={360} step={0.5} onChange={onChange} />}
    </>
  );
}

/** a step that is one of two states */
function TwoWay({ label, value, yes, no, onChange }: { label: string; value: boolean; yes: string; no: string; onChange: (v: boolean) => void }) {
  return (
    <select className="ds-select" aria-label={label} value={value ? 'yes' : 'no'} onChange={(e) => onChange(e.target.value === 'yes')}>
      <option value="yes">{yes}</option>
      <option value="no">{no}</option>
    </select>
  );
}

function StepFields({ step, alliance, spec, places, set }: { step: AutoStep; alliance: Alliance; spec: RobotSpec; places: readonly AutoPlace[]; set: (s: AutoStep) => void }) {
  switch (step.k) {
    case 'drive': {
      const place = placeAt(places, step.x, step.y);
      return (
        <>
          <select
            className="ds-select"
            aria-label="destino"
            value={place?.id ?? ''}
            onChange={(e) => {
              const p = places.find((q) => q.id === e.target.value);
              if (p) set({ k: 'drive', x: p.x, y: p.y, deg: p.deg });
            }}
          >
            <option value="">ponto marcado</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {sideName(p.name, alliance)}
              </option>
            ))}
          </select>
          <span>x</span>
          <NumBox label="x em polegadas" value={step.x} min={-Math.floor(BB_HALF_X)} max={Math.floor(BB_HALF_X)} step={0.5} onChange={(x) => set({ ...step, x })} />
          <span>y</span>
          <NumBox label="y em polegadas" value={step.y} min={-Math.floor(BB_HALF_Y)} max={Math.floor(BB_HALF_Y)} step={0.5} onChange={(y) => set({ ...step, y })} />
          <span>virado para</span>
          <DirectionPick label="direção ao chegar" deg={step.deg} alliance={alliance} free onChange={(deg) => set({ ...step, deg })} />
        </>
      );
    }
    case 'turn':
      return <DirectionPick label="direção" deg={step.deg} alliance={alliance} free={false} onChange={(deg) => set({ ...step, deg: deg ?? 0 })} />;
    case 'flower':
      return (
        <>
          <NumBox label="quantidade" value={step.n} min={1} max={4} onChange={(n) => set({ ...step, n })} />
          <span>{step.n === 1 ? 'elemento' : 'elementos'}</span>
        </>
      );
    case 'wait':
      return (
        <>
          <NumBox label="segundos" value={step.s} min={0} max={30} step={0.5} onChange={(s) => set({ ...step, s })} />
          <span>segundos</span>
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
      return <TwoWay label="estado do coletor" value={step.on} yes="ligado" no="desligado" onChange={(on) => set({ ...step, on })} />;
    case 'ramp':
      return <TwoWay label="estado da rampa" value={step.out} yes="aberta" no="fechada" onChange={(out) => set({ ...step, out })} />;
    case 'wheels':
      return <TwoWay label="jogo de rodas" value={step.tank} yes="tanque" no="mecanum" onChange={(tank) => set({ ...step, tank })} />;
    case 'place':
      // a NECTAR in the choice only on a robot that carries it, or in a program that already asks for it
      return step.nectar || robotCan(spec, { k: 'place', nectar: true }) ? (
        <>
          <TwoWay label="elemento" value={step.nectar} yes="NECTAR" no="POLLEN" onChange={(nectar) => set({ ...step, nectar })} />
          {step.nectar && <span className="ds-badge warn">falta no AUTO</span>}
        </>
      ) : (
        <span>POLLEN</span>
      );
    default:
      return null;
  }
}

export function AutoSteps({
  steps,
  spec,
  alliance,
  selected,
  active,
  onSelect,
  onSteps,
}: {
  steps: AutoStep[];
  spec: RobotSpec;
  alliance: Alliance;
  selected: number | null;
  /** the step the playback is on */
  active: number | null;
  onSelect: (i: number | null) => void;
  /** false when the list was refused (it would pass the program's limits) */
  onSteps: (steps: AutoStep[], select?: number | null) => boolean;
}) {
  const listRef = useRef<HTMLOListElement | null>(null);
  const [drag, setDrag] = useState<{ i: number; gap: number } | null>(null);
  const depth = useMemo(() => depths(steps), [steps]);
  const gap = gapAfter(steps, selected);
  const places = useMemo(() => placesFor(spec), [spec]);
  const palette = useMemo(() => PALETTE.map((p) => ({ ...p, add: p.add.filter((a) => a.make.every((s) => robotCan(spec, s))) })).filter((p) => p.add.length > 0), [spec]);

  const gapAt = (clientY: number): number => {
    const rows = [...(listRef.current?.children ?? [])];
    return rows.filter((li) => {
      const b = li.getBoundingClientRect();
      return clientY > b.top + b.height / 2;
    }).length;
  };
  const drop = (): void => {
    const got = drag && moveBlock(steps, drag.i, drag.gap);
    setDrag(null);
    if (got) onSteps(got.steps, got.at);
    else if (drag) onSelect(drag.i);
  };

  return (
    <>
      {steps.length === 0 && (
        <div className="ds-empty">
          <p className="big">Programa vazio</p>
          <p>Escolha um bloco abaixo ou clique no campo.</p>
        </div>
      )}
      <ol className="ds-auto-steps" ref={listRef}>
        {steps.map((s, i) => {
          const info = s.k === 'comment' ? null : BLOCKS[s.k];
          const name = s.k === 'comment' ? `# ${s.text}` : info!.label;
          const up = nudgeBlock(steps, i, -1);
          const down = nudgeBlock(steps, i, 1);
          const cls = [
            'ds-auto-step',
            info ? `g-${info.group}` : 'g-note',
            depth[i] > 0 ? (depth[i] > 1 ? 'in deep' : 'in') : '',
            selected === i ? 'on' : '',
            active === i ? 'live' : '',
            drag && drag.gap === i ? 'gap-before' : '',
            drag && drag.gap === steps.length && i === steps.length - 1 ? 'gap-after' : '',
          ];
          return (
            <li key={i} className={cls.filter(Boolean).join(' ')} onClick={() => onSelect(i)}>
              <span className="ds-auto-step-main">
                <span className="ds-auto-n">{i + 1}</span>
                {s.k !== 'end' && (
                  <span
                    className="ds-auto-grip"
                    title="Arraste para mudar a ordem"
                    aria-hidden="true"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setDrag({ i, gap: i });
                    }}
                    onPointerMove={(e) => drag && setDrag({ i: drag.i, gap: gapAt(e.clientY) })}
                    onPointerUp={drop}
                    onPointerCancel={() => setDrag(null)}
                    // the click after a drag lands on the card that was HERE, not on the one moved
                    onClick={(e) => e.stopPropagation()}
                  >
                    ⠿
                  </span>
                )}
                {info && (
                  <span className="ds-auto-ico" aria-hidden="true">
                    {info.icon}
                  </span>
                )}
                <button className="ds-auto-name" aria-pressed={selected === i} onClick={() => onSelect(i)}>
                  {name}
                </button>
                <StepFields step={s} alliance={alliance} spec={spec} places={places} set={(n) => onSteps(steps.map((q, j) => (j === i ? n : q)), i)} />
                {!robotCan(spec, s) && <span className="ds-badge warn">seu robô não tem</span>}
              </span>
              {/* only on the selected card: four buttons on every one buried the program */}
              {selected === i && (
              <span className="ds-auto-step-acts" onClick={(e) => e.stopPropagation()}>
                <button className="ds-btn ghost small" aria-label={`Subir: ${name}`} disabled={!up} onClick={() => up && onSteps(up.steps, up.at)}>
                  ↑
                </button>
                <button className="ds-btn ghost small" aria-label={`Descer: ${name}`} disabled={!down} onClick={() => down && onSteps(down.steps, down.at)}>
                  ↓
                </button>
                {s.k !== 'end' && (
                  <button
                    className="ds-btn ghost small"
                    aria-label={`Duplicar: ${name}`}
                    title="Duplicar"
                    onClick={() => {
                      const d = duplicateBlock(steps, i);
                      onSteps(d.steps, d.at);
                    }}
                  >
                    ⧉
                  </button>
                )}
                <button className="ds-btn ghost small" aria-label={`Remover: ${name}`} title="Remover" onClick={() => onSteps(removeBlock(steps, i), null)}>
                  ×
                </button>
              </span>
              )}
            </li>
          );
        })}
      </ol>
      <p className="ds-hint" role="status">
        {selected === null || steps.length === 0
          ? 'O próximo bloco entra no fim.'
          : steps[selected]?.k === 'repeat'
            ? 'O próximo bloco entra dentro do Repetir selecionado.'
            : `O próximo bloco entra depois do passo ${selected + 1}.`}
        {selected !== null && steps.length > 0 && (
          <button className="ds-btn ghost small" onClick={() => onSelect(null)}>
            Pôr no fim
          </button>
        )}
      </p>
      {palette.map((p) => (
        <div key={p.group} className="ds-auto-palette" role="group" aria-label={`Adicionar: ${p.name}`}>
          <span className="cap">{p.name}</span>
          <div className="ds-auto-adds">
            {p.add.map((a) => (
              <button key={a.k} className={`ds-auto-add g-${p.group}`} onClick={() => onSteps(insertAt(steps, gap, a.make), gap)}>
                <span className="ds-auto-ico" aria-hidden="true">
                  {BLOCKS[a.k].icon}
                </span>
                <span>
                  <b>{BLOCKS[a.k].label}</b>
                  <small>{BLOCKS[a.k].hint}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
