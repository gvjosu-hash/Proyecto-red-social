import { useEffect, useRef, useState } from 'react';
import type { MaskShape, Vec2 } from '../types';
import { DEG, dist } from '../utils/geometry';
import { Viewport } from './Viewport';

interface SourceMaskEditorProps {
  src: HTMLImageElement;
  srcKey: string;
  shape: MaskShape;
  feather: number;
  onChange: (shape: MaskShape) => void;
}

type Drag =
  | { kind: 'ellipse-move'; start: Vec2; s0: Extract<MaskShape, { kind: 'ellipse' }> }
  | { kind: 'ellipse-rx' | 'ellipse-ry' | 'ellipse-rot'; s0: Extract<MaskShape, { kind: 'ellipse' }> }
  | { kind: 'vertex'; index: number }
  | { kind: 'poly-move'; start: Vec2; pts0: Vec2[] }
  | { kind: 'lasso'; moved: boolean };

/**
 * Vista de la foto ORIGEN para definir qué parte del rostro se recorta:
 * elipse ajustable o lazo/polígono (dibujo libre o clic a clic, vértices editables).
 */
export function SourceMaskEditor({ src, srcKey, shape, feather, onChange }: SourceMaskEditorProps) {
  const W = src.naturalWidth;
  const H = src.naturalHeight;
  const surfaceRef = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(1);
  const dragRef = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<MaskShape | null>(null);
  /** lazo en construcción (clic a clic o a mano alzada) */
  const [lasso, setLasso] = useState<Vec2[] | null>(null);
  const [hover, setHover] = useState<Vec2 | null>(null);
  /** momento en que se añadió el último punto del lazo (para deshacerlo si era el 1er dedo de un pellizco) */
  const lastAdd = useRef(0);

  const view = draft ?? shape;

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!lasso) return;
      if (e.key === 'Escape') setLasso(null);
      if (e.key === 'Enter' && lasso.length >= 3) {
        onChange({ kind: 'polygon', points: lasso });
        setLasso(null);
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [lasso, onChange]);

  const toImg = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = surfaceRef.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };

  const ellipseHandles = (el: Extract<MaskShape, { kind: 'ellipse' }>, s: number) => {
    const c = Math.cos(el.rotation * DEG);
    const sn = Math.sin(el.rotation * DEG);
    const rx: Vec2 = [el.cx + c * el.rx, el.cy + sn * el.rx];
    const ry: Vec2 = [el.cx - sn * el.ry, el.cy + c * el.ry];
    const rot: Vec2 = [el.cx + sn * (el.ry + 28 / s), el.cy - c * (el.ry + 28 / s)];
    const top: Vec2 = [el.cx + sn * el.ry, el.cy - c * el.ry];
    return { rx, ry, rot, top };
  };

  const inEllipse = (el: Extract<MaskShape, { kind: 'ellipse' }>, p: Vec2) => {
    const c = Math.cos(-el.rotation * DEG);
    const s = Math.sin(-el.rotation * DEG);
    const dx = p[0] - el.cx;
    const dy = p[1] - el.cy;
    const x = c * dx - s * dy;
    const y = s * dx + c * dy;
    return (x * x) / (el.rx * el.rx) + (y * y) / (el.ry * el.ry) <= 1;
  };

  const inPolygon = (pts: Vec2[], p: Vec2) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = toImg(e);
    const s = scaleRef.current;
    const hit = (e.pointerType === 'touch' ? 22 : 9) / s;

    // Lazo clic a clic en curso
    if (lasso) {
      if (lasso.length >= 3 && dist(p, lasso[0]) < hit * 1.5) {
        onChange({ kind: 'polygon', points: lasso });
        setLasso(null);
      } else {
        setLasso([...lasso, p]);
        lastAdd.current = performance.now();
      }
      return;
    }

    if (shape.kind === 'ellipse') {
      const h = ellipseHandles(shape, s);
      if (dist(p, h.rot) < hit) dragRef.current = { kind: 'ellipse-rot', s0: shape };
      else if (dist(p, h.rx) < hit) dragRef.current = { kind: 'ellipse-rx', s0: shape };
      else if (dist(p, h.ry) < hit) dragRef.current = { kind: 'ellipse-ry', s0: shape };
      else if (inEllipse(shape, p)) dragRef.current = { kind: 'ellipse-move', start: p, s0: shape };
      else {
        // clic fuera: recolocar la elipse ahí
        const moved = { ...shape, cx: p[0], cy: p[1] };
        setDraft(moved);
        dragRef.current = { kind: 'ellipse-move', start: p, s0: moved };
      }
      return;
    }

    // Polígono: editar vértice, mover todo (Alt) o empezar un lazo nuevo
    const vi = shape.points.findIndex((v) => dist(v, p) < hit);
    if (vi >= 0) {
      dragRef.current = { kind: 'vertex', index: vi };
    } else if (e.altKey && inPolygon(shape.points, p)) {
      dragRef.current = { kind: 'poly-move', start: p, pts0: shape.points };
    } else {
      setLasso([p]);
      lastAdd.current = performance.now();
      dragRef.current = { kind: 'lasso', moved: false };
    }
  };

  const onViewGesture = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDraft(null);
    if (d?.kind === 'lasso') setLasso(null);
    else if (lasso && performance.now() - lastAdd.current < 400) setLasso(lasso.length > 1 ? lasso.slice(0, -1) : null);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toImg(e);
    if (e.pointerType !== 'touch' || lasso) setHover(p);
    const d = dragRef.current;
    if (!d) return;
    const s = scaleRef.current;
    switch (d.kind) {
      case 'ellipse-move':
        setDraft({ ...d.s0, cx: d.s0.cx + p[0] - d.start[0], cy: d.s0.cy + p[1] - d.start[1] });
        break;
      case 'ellipse-rx': {
        const c = Math.cos(d.s0.rotation * DEG);
        const sn = Math.sin(d.s0.rotation * DEG);
        const proj = (p[0] - d.s0.cx) * c + (p[1] - d.s0.cy) * sn;
        setDraft({ ...d.s0, rx: Math.max(4, Math.abs(proj)) });
        break;
      }
      case 'ellipse-ry': {
        const c = Math.cos(d.s0.rotation * DEG);
        const sn = Math.sin(d.s0.rotation * DEG);
        const proj = -(p[0] - d.s0.cx) * sn + (p[1] - d.s0.cy) * c;
        setDraft({ ...d.s0, ry: Math.max(4, Math.abs(proj)) });
        break;
      }
      case 'ellipse-rot': {
        let deg = Math.atan2(p[1] - d.s0.cy, p[0] - d.s0.cx) / DEG + 90;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        setDraft({ ...d.s0, rotation: ((((deg + 180) % 360) + 360) % 360) - 180 });
        break;
      }
      case 'vertex':
        if (shape.kind === 'polygon') {
          const base = draft?.kind === 'polygon' ? draft.points : shape.points;
          setDraft({ kind: 'polygon', points: base.map((v, i) => (i === d.index ? p : v)) });
        }
        break;
      case 'poly-move':
        setDraft({ kind: 'polygon', points: d.pts0.map(([x, y]) => [x + p[0] - d.start[0], y + p[1] - d.start[1]]) });
        break;
      case 'lasso':
        if (lasso && dist(p, lasso[lasso.length - 1]) > 3 / s) {
          d.moved = true;
          setLasso([...lasso, p]);
        }
        break;
    }
  };

  const onPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    if (d.kind === 'lasso') {
      // trazo a mano alzada: se cierra al soltar; un clic simple sigue en modo clic a clic
      if (d.moved && lasso && lasso.length >= 3) {
        onChange({ kind: 'polygon', points: lasso });
        setLasso(null);
      }
      return;
    }
    if (draft) onChange(draft);
    setDraft(null);
  };

  const onDoubleClick = () => {
    if (lasso && lasso.length >= 3) {
      onChange({ kind: 'polygon', points: lasso });
      setLasso(null);
    }
  };

  return (
    <Viewport width={W} height={H} fitKey={srcKey} cursor="crosshair" onViewGesture={onViewGesture}>
      {(s) => {
        scaleRef.current = s;
        const sw = 1 / s;
        const shapeEl =
          view.kind === 'ellipse' ? (
            <ellipse
              cx={view.cx}
              cy={view.cy}
              rx={view.rx}
              ry={view.ry}
              transform={`rotate(${view.rotation} ${view.cx} ${view.cy})`}
            />
          ) : (
            <polygon points={view.points.map((p) => p.join(',')).join(' ')} />
          );
        const eh = view.kind === 'ellipse' ? ellipseHandles(view, s) : null;
        return (
          <>
            <img src={src.src} alt="Rostro origen" draggable={false} className="absolute inset-0 h-full w-full select-none" />
            <div
              ref={surfaceRef}
              className="absolute inset-0 touch-none"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onDoubleClick={onDoubleClick}
              onPointerLeave={() => setHover(null)}
            >
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`}>
                <defs>
                  <mask id="outside">
                    <rect x={0} y={0} width={W} height={H} fill="#fff" />
                    <g fill="#000">{shapeEl}</g>
                  </mask>
                  <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation={feather / 3} />
                  </filter>
                </defs>
                {!lasso && <rect x={0} y={0} width={W} height={H} fill="#000" opacity={0.55} mask="url(#outside)" />}
                {!lasso && (
                  <g fill="none" stroke="#a99cff" strokeWidth={1.5 * sw}>
                    {shapeEl}
                  </g>
                )}
                {!lasso && feather > 1 && (
                  <g fill="none" stroke="#a99cff" strokeOpacity={0.35} strokeWidth={feather} filter="url(#soft)">
                    {shapeEl}
                  </g>
                )}
                {eh && view.kind === 'ellipse' && !lasso && (
                  <g>
                    <line x1={eh.top[0]} y1={eh.top[1]} x2={eh.rot[0]} y2={eh.rot[1]} stroke="#a99cff" strokeWidth={sw} />
                    <circle cx={eh.rot[0]} cy={eh.rot[1]} r={6 * sw} fill="#8475f7" stroke="#fff" strokeWidth={sw} />
                    {[eh.rx, eh.ry].map((h, i) => (
                      <rect key={i} x={h[0] - 5 * sw} y={h[1] - 5 * sw} width={10 * sw} height={10 * sw} rx={2 * sw} fill="#fff" stroke="#8475f7" strokeWidth={sw} />
                    ))}
                    <circle cx={view.cx} cy={view.cy} r={3 * sw} fill="#a99cff" />
                  </g>
                )}
                {view.kind === 'polygon' && !lasso &&
                  view.points.map((p, i) => (
                    <circle key={i} cx={p[0]} cy={p[1]} r={3.5 * sw} fill="#fff" stroke="#8475f7" strokeWidth={sw} />
                  ))}
                {lasso && (
                  <g>
                    <polyline
                      points={[...lasso, ...(hover && !dragRef.current ? [hover] : [])].map((p) => p.join(',')).join(' ')}
                      fill="rgba(56,189,248,0.12)"
                      stroke="#a99cff"
                      strokeWidth={1.5 * sw}
                      strokeDasharray={`${4 * sw} ${3 * sw}`}
                    />
                    <circle cx={lasso[0][0]} cy={lasso[0][1]} r={6 * sw} fill="none" stroke="#fbbf24" strokeWidth={1.5 * sw} />
                  </g>
                )}
              </svg>
            </div>
          </>
        );
      }}
    </Viewport>
  );
}
