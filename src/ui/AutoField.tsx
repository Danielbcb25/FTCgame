import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameSettings } from '../game';
import type { Alliance, RobotState, StartPose, Vec2, World } from '../types';
import { DEFAULT_ASSISTS } from '../sim/spawn';
import { BB_HALF_X, BB_HALF_Y, BB_VIEW_MARGIN } from '../games/biobuzz/config';
import { BIOBUZZ_SIM } from '../games/biobuzz/sim';
import { drawBiobuzzField } from '../games/biobuzz/drawField';
import { drawBiobuzzRobot } from '../games/biobuzz/drawRobot';
import { drawBiobuzzBalls } from '../games/biobuzz/draw';
import { gapAfter, insertAt } from '../games/biobuzz/auto/edit';
import { placesFor, roundPose, sideName, START_PLACES, startPlaceOf, startPoseOf } from '../games/biobuzz/auto/places';
import type { AutoStep } from '../games/biobuzz/auto/program';
import { createPoseSandbox, type PoseSandbox } from '../games/biobuzz/auto/sandbox';
import type { AutoSimResult } from '../games/biobuzz/auto/simulate';
import { DirectionPick } from './AutoSteps';

/**
 * THE FIELD OF THE AUTO EDITOR — one canvas, three things to do on it.
 *
 *  • path:  the DRIVE points. Click adds one, drag moves one.
 *  • robot: a robot to try places with (`auto/sandbox.ts`), dragged or driven, whose pose becomes
 *           a step. Nobody has to read coordinates off a drawing.
 *  • start: where the robot begins, dragged along the walls G304 allows.
 *
 * Poses in props are the program's frame (blue); the canvas is the actual field, so red is drawn
 * rotated and every pointer position goes through `flip`.
 */

export type FieldTool = 'path' | 'robot' | 'start';

const SPAN = (Math.max(BB_HALF_X, BB_HALF_Y) + BB_VIEW_MARGIN) * 2;
const CANVAS = 420;
const HANDLE = 20;
const UP: Vec2 = { x: 0, y: 1 };
const TOOLS: { id: FieldTool; name: string }[] = [
  { id: 'path', name: 'Caminho' },
  { id: 'robot', name: 'Mover robô' },
  { id: 'start', name: 'Início' },
];
const KEYS: Record<string, [x: number, y: number, turn: number]> = {
  KeyW: [0, 1, 0],
  ArrowUp: [0, 1, 0],
  KeyS: [0, -1, 0],
  ArrowDown: [0, -1, 0],
  KeyA: [-1, 0, 0],
  ArrowLeft: [-1, 0, 0],
  KeyD: [1, 0, 0],
  ArrowRight: [1, 0, 0],
  KeyQ: [0, 0, 1],
  KeyE: [0, 0, -1],
};

/** the field is hardcoded dark in both themes, so what is drawn on it is too */
function dot(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, r: number, fill: string, line: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, -1);
  ctx.fillStyle = line;
  ctx.font = '600 4.6px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0.3);
  ctx.restore();
}

export function AutoField({
  settings,
  alliance,
  startIndex,
  startPose,
  steps,
  editable,
  selected,
  tool,
  onTool,
  onSelect,
  onSteps,
  onStart,
  result,
  frame,
}: {
  settings: GameSettings;
  alliance: Alliance;
  startIndex: number;
  startPose: StartPose | null;
  steps: AutoStep[];
  /** false while the code does not parse: the field shows, and changes nothing */
  editable: boolean;
  selected: number | null;
  tool: FieldTool;
  onTool: (t: FieldTool) => void;
  onSelect: (i: number | null) => void;
  onSteps: (steps: AutoStep[], select?: number | null) => boolean;
  onStart: (p: StartPose) => void;
  result: AutoSimResult | null;
  /** which point of `result.path` the playback is on */
  frame: number;
}) {
  const { spec } = settings;
  const flip = alliance === 'red' ? -1 : 1;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sandbox = useRef<PoseSandbox | null>(null);
  const keys = useRef(new Set<string>());
  const drag = useRef<{ what: 'move' | 'turn' | 'point'; dx: number; dy: number; step: number } | null>(null);
  /** the DRIVE point under the pointer, written to the program when it is let go */
  const [moving, setMoving] = useState<{ step: number; x: number; y: number } | null>(null);
  const places = useMemo(() => placesFor(settings.spec), [settings.spec]);
  const [read, setRead] = useState({ x: 0, y: 0, deg: 0, parked: false, over: false, shot: null as PoseSandbox['shot'] });

  const world: World = useMemo(
    () => BIOBUZZ_SIM.createWorld('match', 1, [{ id: 0, alliance, spec, assists: DEFAULT_ASSISTS, startIndex, startPose: startPose ?? undefined }]),
    [alliance, spec, startIndex, startPose],
  );
  /** where this program starts, program frame, whatever it is defined by */
  const start: StartPose = useMemo(() => {
    const r = world.robots[0];
    const deg = (r.heading * 180) / Math.PI - (flip < 0 ? 180 : 0);
    return { x: r.pos.x * flip, y: r.pos.y * flip, headingDeg: Math.round((((deg % 360) + 360) % 360) * 10) / 10 };
  }, [world, flip]);

  const points = useMemo(
    () => steps.flatMap((s, i) => (s.k === 'drive' ? [{ step: i, x: moving?.step === i ? moving.x : s.x, y: moving?.step === i ? moving.y : s.y }] : [])),
    [steps, moving],
  );

  const draw = useCallback((): void => {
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
    const box = tool === 'robot' ? sandbox.current : null;
    const w = box?.world ?? world;
    drawBiobuzzField(ctx, w);
    if (box) drawBiobuzzBalls(ctx, w, UP, 0);
    let r: RobotState = w.robots[0];
    if (!box && result && tool === 'path') {
      const p = result.path[Math.min(frame, result.path.length - 1)];
      if (p) r = { ...r, pos: { x: p.x, y: p.y }, heading: p.h, turretHeading: p.h };
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      result.path.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.stroke();
    } else if (tool === 'path' && points.length > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(r.pos.x, r.pos.y);
      points.forEach((p) => ctx.lineTo(p.x * flip, p.y * flip));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    drawBiobuzzRobot(ctx, r, false, [], UP, w);
    if (tool !== 'path') {
      const hx = r.pos.x + Math.cos(r.heading) * HANDLE;
      const hy = r.pos.y + Math.sin(r.heading) * HANDLE;
      ctx.strokeStyle = '#37d67a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(r.pos.x, r.pos.y);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      dot(ctx, hx, hy, '', 3.4, '#0d1720', '#37d67a');
    }
    if (tool === 'start') {
      START_PLACES.forEach((p, i) => {
        const at = startPoseOf(spec, p.pose);
        dot(ctx, at.x * flip, at.y * flip, String(i + 1), 4, 'rgba(13,23,32,0.75)', '#ffd166');
      });
    } else {
      points.forEach((p) => {
        const on = p.step === selected;
        dot(ctx, p.x * flip, p.y * flip, String(p.step + 1), on ? 4.4 : 3.6, on ? '#ffd166' : '#0d1720', on ? '#0d1720' : '#ffffff');
      });
    }
  }, [tool, world, result, frame, points, flip, selected, spec]);

  useEffect(draw, [draw]);

  // ── the robot to try places with ──────────────────────────────────────────
  const lastPose = useRef<StartPose | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (tool !== 'robot') return;
    const box = createPoseSandbox({ spec, alliance, pose: lastPose.current ?? startRef.current });
    sandbox.current = box;
    const held = keys.current;
    canvasRef.current?.focus({ preventScroll: true });
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let shown = '';
    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop);
      acc = Math.min(0.1, acc + (now - last) / 1000);
      last = now;
      const cmd = { x: 0, y: 0, turn: 0 };
      for (const k of held) {
        cmd.x += KEYS[k][0];
        cmd.y += KEYS[k][1];
        cmd.turn += KEYS[k][2];
      }
      for (; acc >= 1 / 60; acc -= 1 / 60) if (!drag.current) box.tick(cmd);
      drawRef.current();
      const p = box.pose;
      lastPose.current = p;
      const next = { ...roundPose(p), parked: box.parked, over: box.overLine, shot: box.shot ? { running: box.shot.running, thrown: box.shot.thrown, scored: box.shot.scored, of: box.shot.of } : null };
      const key = JSON.stringify(next);
      if (key !== shown) {
        shown = key;
        setRead(next);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      held.clear();
      sandbox.current = null;
    };
  }, [tool, spec, alliance]);

  // ── the pointer ───────────────────────────────────────────────────────────
  /** the pointer in the program's frame */
  const at = (e: React.PointerEvent): Vec2 | null => {
    const b = canvasRef.current?.getBoundingClientRect();
    if (!b) return null;
    return { x: ((e.clientX - b.left) / b.width - 0.5) * SPAN * flip, y: -((e.clientY - b.top) / b.height - 0.5) * SPAN * flip };
  };
  const inside = (v: number, half: number): number => Math.max(-Math.floor(half), Math.min(Math.floor(half), Math.round(v)));
  const poseNow = (): StartPose => (tool === 'robot' && sandbox.current ? sandbox.current.pose : start);
  const put = (p: StartPose): void => {
    if (tool === 'robot') sandbox.current?.place(p);
    else if (editable) onStart(startPoseOf(spec, p));
  };

  const down = (e: React.PointerEvent): void => {
    const p = at(e);
    if (!p || !editable) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'path') {
      // the nearest point under the finger; the later of two that overlap is the one on top
      const hit = [...points].reverse().find((q) => Math.hypot(q.x - p.x, q.y - p.y) < 6);
      if (hit) {
        onSelect(hit.step);
        drag.current = { what: 'point', dx: hit.x - p.x, dy: hit.y - p.y, step: hit.step };
      } else {
        const gap = gapAfter(steps, selected);
        onSteps(insertAt(steps, gap, [{ k: 'drive', x: inside(p.x, BB_HALF_X), y: inside(p.y, BB_HALF_Y), deg: null }]), gap);
      }
      return;
    }
    const pose = poseNow();
    const h = (pose.headingDeg * Math.PI) / 180;
    if (Math.hypot(pose.x + Math.cos(h) * HANDLE - p.x, pose.y + Math.sin(h) * HANDLE - p.y) < 6) {
      drag.current = { what: 'turn', dx: 0, dy: 0, step: -1 };
      return;
    }
    const near = Math.hypot(pose.x - p.x, pose.y - p.y) < 11;
    if (tool === 'start' && !near) {
      const mark = START_PLACES.find((q) => {
        const s = startPoseOf(spec, q.pose);
        return Math.hypot(s.x - p.x, s.y - p.y) < 6;
      });
      if (mark) {
        put(mark.pose);
        return;
      }
    }
    drag.current = { what: 'move', dx: near ? pose.x - p.x : 0, dy: near ? pose.y - p.y : 0, step: -1 };
    if (!near) put({ x: p.x, y: p.y, headingDeg: pose.headingDeg });
  };
  const move = (e: React.PointerEvent): void => {
    const d = drag.current;
    const p = d && at(e);
    if (!d || !p) return;
    if (d.what === 'point') setMoving({ step: d.step, x: inside(p.x + d.dx, BB_HALF_X), y: inside(p.y + d.dy, BB_HALF_Y) });
    else if (d.what === 'turn') {
      const pose = poseNow();
      // whole fives: a hand cannot hold a degree, and round numbers are easier to repeat
      const deg = Math.round((Math.atan2(p.y - pose.y, p.x - pose.x) * 180) / Math.PI / 5) * 5;
      put({ x: pose.x, y: pose.y, headingDeg: (deg + 360) % 360 });
    } else put({ x: p.x + d.dx, y: p.y + d.dy, headingDeg: poseNow().headingDeg });
  };
  const up = (): void => {
    const d = drag.current;
    drag.current = null;
    if (d?.what !== 'point' || !moving) return;
    setMoving(null);
    const s = steps[d.step];
    if (s?.k === 'drive' && (s.x !== moving.x || s.y !== moving.y)) onSteps(steps.map((q, i) => (i === d.step && q.k === 'drive' ? { ...q, x: moving.x, y: moving.y } : q)), d.step);
  };

  const sel = selected !== null ? steps[selected] : undefined;
  const here = { x: read.x, y: read.y, deg: read.deg };
  const addHere = (): void => {
    const gap = gapAfter(steps, selected);
    onSteps(insertAt(steps, gap, [{ k: 'drive', ...here }]), gap);
  };
  const turnBy = (d: number): void => {
    const p = poseNow();
    put({ ...p, headingDeg: (Math.round((p.headingDeg + d) / 5) * 5 + 360) % 360 });
  };
  const place = startPlaceOf(spec, start);

  return (
    <>
      <div className="ds-segs" role="group" aria-label="O que fazer no campo">
        {TOOLS.map((t) => (
          <button key={t.id} className={`ds-seg${tool === t.id ? ' on' : ''}`} aria-pressed={tool === t.id} onClick={() => onTool(t.id)}>
            {t.name}
          </button>
        ))}
      </div>
      <canvas
        ref={canvasRef}
        className={`ds-startpos-canvas ds-auto-field ${tool}`}
        tabIndex={tool === 'robot' ? 0 : -1}
        role="img"
        aria-label={
          tool === 'path'
            ? 'Campo com o caminho do robô. Um clique adiciona um passo Dirigir até.'
            : tool === 'robot'
              ? 'Campo com o robô de teste. Use W, A, S, D para andar e Q, E para girar.'
              : 'Campo com a posição inicial do robô.'
        }
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={(e) => {
          if (tool !== 'robot' || !KEYS[e.code] || e.ctrlKey || e.metaKey || e.altKey) return;
          e.preventDefault();
          keys.current.add(e.code);
        }}
        onKeyUp={(e) => keys.current.delete(e.code)}
        onBlur={() => keys.current.clear()}
      />
      {tool === 'path' && <p className="ds-hint">Clique no campo para adicionar um ponto e arraste um número para mudá-lo de lugar.</p>}
      {tool === 'robot' && (
        <>
          <p className="ds-hint">Arraste o robô ou dirija com W, A, S, D. Gire com Q e E ou pela bolinha verde.</p>
          <p className="ds-auto-read" role="status">
            <b>
              x {read.x} · y {read.y} · {read.deg}°
            </b>
            {read.parked && <span className="ds-badge accent">Vale PARK</span>}
            {read.over && <span className="ds-badge warn">Passou da linha central</span>}
            {read.shot && (
              <span className={`ds-badge ${!read.shot.running && read.shot.scored === read.shot.of ? 'accent' : 'warn'}`}>
                {read.shot.running ? 'Atirando… ' : ''}
                {!read.shot.running && read.shot.thrown === 0 ? 'Não alcança a HIVE daqui' : `${read.shot.scored} de ${read.shot.of} na HIVE`}
              </span>
            )}
          </p>
          <div className="ds-field-row">
            <button className="ds-btn primary small" disabled={!editable} onClick={addHere}>
              Adicionar como passo
            </button>
            <button
              className="ds-btn small"
              disabled={!editable || sel?.k !== 'drive'}
              onClick={() => selected !== null && onSteps(steps.map((q, i) => (i === selected ? { k: 'drive', ...here } : q)), selected)}
            >
              {sel?.k === 'drive' ? `Usar no passo ${selected! + 1}` : 'Usar no passo selecionado'}
            </button>
            <button className="ds-btn small" disabled={read.shot?.running} onClick={() => sandbox.current?.shoot()}>
              Testar tiro daqui
            </button>
          </div>
          <div className="ds-field-row">
            <select
              className="ds-select"
              aria-label="Levar o robô para"
              value=""
              onChange={(e) => {
                const p = places.find((q) => q.id === e.target.value);
                if (p) put({ x: p.x, y: p.y, headingDeg: ((p.deg ?? here.deg) + 360) % 360 });
                else if (e.target.value === 'start') put(start);
                else if (sel?.k === 'drive') put({ x: sel.x, y: sel.y, headingDeg: ((sel.deg ?? here.deg) + 360) % 360 });
              }}
            >
              <option value="" disabled>
                Levar o robô para…
              </option>
              <option value="start">Posição inicial</option>
              {sel?.k === 'drive' && <option value="step">Passo {selected! + 1}</option>}
              {places.map((p) => (
                <option key={p.id} value={p.id}>
                  {sideName(p.name, alliance)}
                </option>
              ))}
            </select>
            <button className="ds-btn ghost small" aria-label="Girar 15° para a esquerda" onClick={() => turnBy(15)}>
              ↺ 15°
            </button>
            <button className="ds-btn ghost small" aria-label="Girar 15° para a direita" onClick={() => turnBy(-15)}>
              ↻ 15°
            </button>
          </div>
        </>
      )}
      {tool === 'start' && (
        <>
          <p className="ds-hint">Toque em um número ou arraste o robô pela parede. Ele para sempre em um lugar permitido pela regra G304.</p>
          <div className="ds-field-row">
            <label className="ds-field">
              <span className="cap">Lugar</span>
              <select
                className="ds-select"
                value={place?.id ?? ''}
                disabled={!editable}
                onChange={(e) => {
                  const p = START_PLACES.find((q) => q.id === e.target.value);
                  if (p) put(p.pose);
                }}
              >
                {!place && <option value="">Personalizado</option>}
                {START_PLACES.map((p, i) => (
                  <option key={p.id} value={p.id}>
                    {i + 1}. {sideName(p.name, alliance)}
                  </option>
                ))}
              </select>
            </label>
            <label className="ds-field">
              <span className="cap">Virado para</span>
              <DirectionPick label="direção inicial" free={false} alliance={alliance} deg={roundPose(start).deg} onChange={(deg) => put({ ...start, headingDeg: ((deg ?? 0) + 360) % 360 })} />
            </label>
          </div>
        </>
      )}
    </>
  );
}
