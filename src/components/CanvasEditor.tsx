import { useEffect, useRef, useState } from 'react';
import type { Adjustments, BrushSettings, Tool, Transform, Vec2 } from '../types';
import { drawComposite, get2d } from '../utils/imageProcessing';
import { DEG, bgToLayer, dist, layerToBg } from '../utils/geometry';
import { Viewport } from './Viewport';
import type { WarpMesh } from '../utils/warp';
import type { PlacedMask } from '../utils/segmentation';

interface CanvasEditorProps {
  bg: HTMLImageElement;
  bgKey: string;
  /** capa del rostro final (ajustes + borrador), o null si no hay rostro */
  face: HTMLCanvasElement | null;
  renderTick: number;
  transform: Transform;
  adjustments: Adjustments;
  showOriginal: boolean;
  tool: Tool;
  brush: BrushSettings;
  /** borrador en modo restaurar (Alt invierte) */
  restoreMode?: boolean;
  sampleRadius: number;
  bgPoint: Vec2 | null;
  /** punto del rostro en coordenadas del recorte */
  facePoint: Vec2 | null;
  /** tamaño del recorte sin deformar (el borrador y las muestras trabajan ahí) */
  layerSize: { w: number; h: number } | null;
  /** malla de adaptación de forma activa (el lienzo `face` ya viene deformado) */
  warp: WarpMesh | null;
  /** contorno de la cara de la escena, para mostrarlo como guía */
  sceneOutline: Vec2[] | null;
  /** pelo de la escena dibujado por delante del rostro */
  overlay: PlacedMask | null;
  onTransform: (t: Transform) => void;
  onTransformEnd: () => void;
  /** coordenadas y radio en píxeles del recorte */
  onEraseDab: (x: number, y: number, radius: number, restore: boolean) => void;
  onStrokeEnd: () => void;
  onPickBg: (p: Vec2) => void;
  onPickFace: (cropPoint: Vec2) => void;
}

type Drag =
  | { kind: 'move'; start: Vec2; t0: Transform }
  | { kind: 'scale'; d0: number; t0: Transform }
  | { kind: 'rotate'; a0: number; t0: Transform }
  | { kind: 'erase'; last: Vec2; restore: boolean }
  | { kind: 'pinch'; d0: number; a0: number; c0: Vec2; t0: Transform };

const CURSORS: Record<Tool, string> = {
  move: 'move',
  mask: 'default',
  eraser: 'none',
  pickBg: 'crosshair',
  pickFace: 'crosshair',
};

/** Lienzo principal de composición: fondo + rostro transformado + guías. */
export function CanvasEditor(props: CanvasEditorProps) {
  const { bg, face, transform: t, tool, brush } = props;
  const W = bg.naturalWidth;
  const H = bg.naturalHeight;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  /** punteros activos (coordenadas del fondo) para gestos de dos dedos */
  const pointers = useRef(new Map<number, Vec2>());
  const scaleRef = useRef(1);
  const [hover, setHover] = useState<Vec2 | null>(null);
  const [altDown, setAltDown] = useState(false);

  // Redibujar la composición (coalescido a un frame)
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const c = canvasRef.current;
      if (!c) return;
      drawComposite(get2d(c), bg, face, t, props.adjustments, !props.showOriginal, props.overlay);
    });
    return () => cancelAnimationFrame(id);
  }, [bg, face, t, props.adjustments, props.showOriginal, props.renderTick, props.overlay]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => setAltDown(e.altKey);
    window.addEventListener('keydown', k);
    window.addEventListener('keyup', k);
    return () => {
      window.removeEventListener('keydown', k);
      window.removeEventListener('keyup', k);
    };
  }, []);

  const toBg = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = surfaceRef.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };

  const fw = face?.width ?? 0;
  const fh = face?.height ?? 0;
  const lw = props.layerSize?.w ?? fw;
  const lh = props.layerSize?.h ?? fh;
  /** punto del fondo -> píxel del recorte sin deformar */
  const toCrop = (q: Vec2): Vec2 => {
    const l = bgToLayer(t, q);
    if (props.warp) return props.warp.inverse(l);
    return [l[0] + lw / 2, l[1] + lh / 2];
  };

  const handles = (s: number) => {
    const corners = (
      [
        [-fw / 2, -fh / 2],
        [fw / 2, -fh / 2],
        [fw / 2, fh / 2],
        [-fw / 2, fh / 2],
      ] as Vec2[]
    ).map((p) => layerToBg(t, p));
    const top = layerToBg(t, [0, -fh / 2]);
    const up: Vec2 = [Math.sin(t.rotation * DEG), -Math.cos(t.rotation * DEG)];
    const rot: Vec2 = [top[0] + (up[0] * 32) / s, top[1] + (up[1] * 32) / s];
    return { corners, top, rot };
  };

  const eraseTo = (q: Vec2, restore: boolean, from?: Vec2) => {
    const radius = brush.size / 2 / scaleRef.current / t.scale;
    const b = toCrop(q);
    if (!from) {
      props.onEraseDab(b[0], b[1], radius, restore);
      return;
    }
    const a = toCrop(from);
    const d = dist(a, b);
    const step = Math.max(0.5, radius * 0.2);
    const n = Math.max(1, Math.ceil(d / step));
    for (let i = 1; i <= n; i++) {
      const k = i / n;
      props.onEraseDab(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, radius, restore);
    }
  };

  const pinchStart = (): Drag | null => {
    const pts = [...pointers.current.values()];
    if (pts.length < 2) return null;
    const [a, b] = pts;
    return {
      kind: 'pinch',
      d0: Math.max(1, dist(a, b)),
      a0: Math.atan2(b[1] - a[1], b[0] - a[0]),
      c0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      t0: t,
    };
  };

  /** Cancela la acción de un dedo cuando empieza un gesto de dos. */
  const cancelSingle = () => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.kind === 'erase') props.onStrokeEnd();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const q = toBg(e);
    const s = scaleRef.current;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, q);
    const touch = e.pointerType === 'touch';

    // Segundo dedo con la herramienta Mover: escalar + rotar + mover a la vez
    if (pointers.current.size === 2 && tool === 'move' && face) {
      cancelSingle();
      dragRef.current = pinchStart();
      return;
    }
    if (pointers.current.size > 1) return;

    if (tool === 'pickBg') return props.onPickBg(q);
    if (tool === 'pickFace') {
      if (face) props.onPickFace(toCrop(q));
      return;
    }
    if (!face) return;
    if (tool === 'eraser') {
      const restore = !!props.restoreMode !== e.altKey;
      dragRef.current = { kind: 'erase', last: q, restore };
      eraseTo(q, restore);
      return;
    }
    if (tool === 'move') {
      const h = handles(s);
      const hit = (touch ? 22 : 10) / s;
      if (dist(q, h.rot) < hit * 1.3) {
        dragRef.current = { kind: 'rotate', a0: Math.atan2(q[1] - t.y, q[0] - t.x), t0: t };
      } else if (h.corners.some((c) => dist(q, c) < hit)) {
        dragRef.current = { kind: 'scale', d0: Math.max(1, dist(q, [t.x, t.y])), t0: t };
      } else {
        dragRef.current = { kind: 'move', start: q, t0: t };
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const q = toBg(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, q);
    if (e.pointerType !== 'touch' || dragRef.current?.kind === 'erase') setHover(q);
    const d = dragRef.current;
    if (!d) return;
    switch (d.kind) {
      case 'pinch': {
        const pts = [...pointers.current.values()];
        if (pts.length < 2) return;
        const [a, b] = pts;
        const k = dist(a, b) / d.d0;
        const da = Math.atan2(b[1] - a[1], b[0] - a[0]) - d.a0;
        const c: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        // el centro del rostro gira y escala alrededor del centro del gesto
        const ox = d.t0.x - d.c0[0];
        const oy = d.t0.y - d.c0[1];
        const cs = Math.cos(da);
        const sn = Math.sin(da);
        props.onTransform({
          ...d.t0,
          scale: Math.max(0.02, d.t0.scale * k),
          rotation: d.t0.rotation + da / DEG,
          x: c[0] + (cs * ox - sn * oy) * k,
          y: c[1] + (sn * ox + cs * oy) * k,
        });
        break;
      }
      case 'move':
        props.onTransform({ ...d.t0, x: d.t0.x + q[0] - d.start[0], y: d.t0.y + q[1] - d.start[1] });
        break;
      case 'scale': {
        const k = dist(q, [d.t0.x, d.t0.y]) / d.d0;
        props.onTransform({ ...d.t0, scale: Math.max(0.02, d.t0.scale * k) });
        break;
      }
      case 'rotate': {
        let deg = d.t0.rotation + (Math.atan2(q[1] - d.t0.y, q[0] - d.t0.x) - d.a0) / DEG;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        deg = ((((deg + 180) % 360) + 360) % 360) - 180;
        props.onTransform({ ...d.t0, rotation: deg });
        break;
      }
      case 'erase':
        eraseTo(q, d.restore, d.last);
        d.last = q;
        break;
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const d = dragRef.current;
    if (d?.kind === 'pinch') {
      // al levantar un dedo, el otro sigue moviendo el rostro sin saltos
      const rest = [...pointers.current.values()][0];
      dragRef.current = rest ? { kind: 'move', start: rest, t0: t } : null;
      if (!rest) props.onTransformEnd();
      return;
    }
    dragRef.current = null;
    if (e.pointerType === 'touch') setHover(null);
    if (!d) return;
    if (d.kind === 'erase') props.onStrokeEnd();
    else props.onTransformEnd();
  };

  // Rueda: escalar (o rotar con Mayús) el rostro con la herramienta Mover
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    let timer: number | undefined;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || tool !== 'move' || !face) return;
      e.preventDefault();
      if (e.shiftKey) props.onTransform({ ...t, rotation: t.rotation + (e.deltaY > 0 ? 1 : -1) });
      else props.onTransform({ ...t, scale: Math.max(0.02, t.scale * (e.deltaY > 0 ? 1 / 1.03 : 1.03)) });
      clearTimeout(timer);
      timer = window.setTimeout(props.onTransformEnd, 300);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      clearTimeout(timer);
    };
  });

  return (
    <Viewport
      width={W}
      height={H}
      fitKey={props.bgKey}
      cursor={CURSORS[tool]}
      pinchView={tool !== 'move' || !face}
      onViewGesture={() => {
        cancelSingle();
        pointers.current.clear();
        setHover(null);
      }}
    >
      {(s) => {
        scaleRef.current = s;
        const sw = 1 / s; // 1 px de pantalla en coordenadas del fondo
        const h = face ? handles(s) : null;
        const facePt =
          props.facePoint && face
            ? layerToBg(t, props.warp ? props.warp.forward(props.facePoint) : [props.facePoint[0] - lw / 2, props.facePoint[1] - lh / 2])
            : null;
        return (
          <>
            <canvas ref={canvasRef} width={W} height={H} className="absolute inset-0 h-full w-full" />
            <div
              ref={surfaceRef}
              className="absolute inset-0 touch-none"
              style={{ cursor: CURSORS[tool] }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={(e) => e.pointerType !== 'touch' && setHover(null)}
            >
              <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`}>
                {h && tool === 'move' && !props.showOriginal && (
                  <g>
                    <polygon
                      points={h.corners.map((c) => c.join(',')).join(' ')}
                      fill="none"
                      stroke="#a99cff"
                      strokeWidth={sw}
                      strokeDasharray={`${4 * sw} ${3 * sw}`}
                    />
                    <line x1={h.top[0]} y1={h.top[1]} x2={h.rot[0]} y2={h.rot[1]} stroke="#a99cff" strokeWidth={sw} />
                    <circle cx={h.rot[0]} cy={h.rot[1]} r={6 * sw} fill="#8475f7" stroke="#fff" strokeWidth={sw} />
                    {h.corners.map((c, i) => (
                      <rect
                        key={i}
                        x={c[0] - 5 * sw}
                        y={c[1] - 5 * sw}
                        width={10 * sw}
                        height={10 * sw}
                        rx={2 * sw}
                        fill="#fff"
                        stroke="#8475f7"
                        strokeWidth={sw}
                      />
                    ))}
                    <line x1={t.x - 6 * sw} y1={t.y} x2={t.x + 6 * sw} y2={t.y} stroke="#a99cff" strokeWidth={sw} />
                    <line x1={t.x} y1={t.y - 6 * sw} x2={t.x} y2={t.y + 6 * sw} stroke="#a99cff" strokeWidth={sw} />
                  </g>
                )}
                {props.sceneOutline && tool === 'move' && !props.showOriginal && (
                  <polygon
                    points={props.sceneOutline.map((p) => p.join(',')).join(' ')}
                    fill="none"
                    stroke="#fbbf24"
                    strokeOpacity={0.8}
                    strokeWidth={1.5 * sw}
                    strokeDasharray={`${3 * sw} ${3 * sw}`}
                  />
                )}
                {props.bgPoint && (tool === 'pickBg' || tool === 'pickFace') && (
                  <SampleMarker p={props.bgPoint} r={props.sampleRadius} sw={sw} color="#f59e0b" label="F" />
                )}
                {facePt && (tool === 'pickBg' || tool === 'pickFace') && (
                  <SampleMarker p={facePt} r={props.sampleRadius} sw={sw} color="#f472b6" label="R" />
                )}
                {hover && tool === 'eraser' && (
                  <>
                    <circle cx={hover[0]} cy={hover[1]} r={(brush.size / 2) * sw} fill="none" stroke="#000" strokeOpacity={0.6} strokeWidth={2 * sw} />
                    <circle cx={hover[0]} cy={hover[1]} r={(brush.size / 2) * sw} fill="none" stroke={altDown !== !!props.restoreMode ? '#4ade80' : '#fff'} strokeWidth={sw} />
                    <circle
                      cx={hover[0]}
                      cy={hover[1]}
                      r={(brush.size / 2) * sw * (brush.hardness / 100)}
                      fill="none"
                      stroke="#fff"
                      strokeOpacity={0.4}
                      strokeWidth={sw}
                      strokeDasharray={`${2 * sw} ${2 * sw}`}
                    />
                  </>
                )}
                {hover && (tool === 'pickBg' || tool === 'pickFace') && (
                  <circle
                    cx={hover[0]}
                    cy={hover[1]}
                    r={props.sampleRadius}
                    fill="none"
                    stroke={tool === 'pickBg' ? '#f59e0b' : '#f472b6'}
                    strokeWidth={1.5 * sw}
                  />
                )}
              </svg>
            </div>
          </>
        );
      }}
    </Viewport>
  );
}

function SampleMarker({ p, r, sw, color, label }: { p: Vec2; r: number; sw: number; color: string; label: string }) {
  return (
    <g>
      <circle cx={p[0]} cy={p[1]} r={r} fill="none" stroke="#000" strokeOpacity={0.5} strokeWidth={3 * sw} />
      <circle cx={p[0]} cy={p[1]} r={r} fill="none" stroke={color} strokeWidth={1.5 * sw} />
      <text x={p[0] + r + 4 * sw} y={p[1] - r} fill={color} fontSize={12 * sw} fontWeight={700} stroke="#000" strokeWidth={0.4 * sw}>
        {label}
      </text>
    </g>
  );
}
