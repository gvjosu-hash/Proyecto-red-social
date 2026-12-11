import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';

interface ViewportProps {
  /** tamaño del contenido en píxeles de imagen */
  width: number;
  height: number;
  /** se llama con la escala efectiva (px pantalla / px imagen) */
  children: (displayScale: number) => ReactNode;
  /** cambia para forzar "ajustar a la ventana" (p. ej. nueva imagen) */
  fitKey?: string | number;
  cursor?: string;
  /**
   * Si es true, dos dedos hacen zoom/desplazamiento de la vista. Si es false,
   * el gesto se deja pasar al contenido (p. ej. para escalar/rotar el rostro).
   */
  pinchView?: boolean;
  /** se avisa al empezar un gesto de vista para que el contenido cancele su acción */
  onViewGesture?: () => void;
}

type Pinch = { d0: number; c0: [number, number]; z0: number; sl: number; st: number };

/**
 * Contenedor con zoom y desplazamiento. El contenido se dibuja a resolución
 * nativa y se escala con CSS.
 *  - Ratón: Ctrl/⌘ + rueda = zoom; Espacio + arrastrar o botón central = desplazar.
 *  - Táctil: pellizcar = zoom; arrastrar con dos dedos = desplazar.
 */
export function Viewport({ width, height, children, fitKey, cursor, pinchView = true, onViewGesture }: ViewportProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const [spaceDown, setSpaceDown] = useState(false);
  const panRef = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);
  const touches = useRef(new Map<number, [number, number]>());
  const pinchRef = useRef<Pinch | null>(null);
  const [pad, setPad] = useState(24);

  const computeFit = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !width || !height) return;
    const p = el.clientWidth < 640 ? 8 : 24;
    setPad(p);
    setFitScale(Math.min((el.clientWidth - p * 2) / width, (el.clientHeight - p * 2) / height, 4));
  }, [width, height]);

  useLayoutEffect(() => {
    computeFit();
    setZoom(1);
  }, [computeFit, fitKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(computeFit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [computeFit]);

  useEffect(() => {
    const isTyping = (e: KeyboardEvent) => (e.target as HTMLElement)?.closest('input, textarea, select');
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e)) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceDown(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const scale = fitScale * zoom;

  /** Fija el zoom manteniendo fijo el punto de pantalla (cx, cy). */
  const setZoomAt = useCallback((nz: number, cx?: number, cy?: number, scrollFrom?: { sl: number; st: number; z: number }) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (cx ?? rect.left + rect.width / 2) - rect.left;
    const py = (cy ?? rect.top + rect.height / 2) - rect.top;
    const z0 = scrollFrom?.z ?? zoomRef.current;
    const sl = scrollFrom?.sl ?? el.scrollLeft;
    const st = scrollFrom?.st ?? el.scrollTop;
    const z = Math.min(16, Math.max(0.2, nz));
    const ratio = z / z0;
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = (sl + px) * ratio - px;
      el.scrollTop = (st + py) * ratio - py;
    });
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoomAt(zoomRef.current * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setZoomAt]);

  const pinchState = (): Pinch | null => {
    const pts = [...touches.current.values()];
    if (pts.length < 2) return null;
    const [a, b] = pts;
    const el = scrollRef.current!;
    return {
      d0: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])),
      c0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      z0: zoomRef.current,
      sl: el.scrollLeft,
      st: el.scrollTop,
    };
  };

  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinchView && touches.current.size === 2) {
        e.stopPropagation();
        pinchRef.current = pinchState();
        onViewGesture?.();
        return;
      }
      if (pinchRef.current) e.stopPropagation();
      return;
    }
    if (spaceDown || e.button === 1) {
      e.stopPropagation();
      e.preventDefault();
      const el = scrollRef.current!;
      panRef.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    }
  };

  const onPointerMoveCapture = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, [e.clientX, e.clientY]);
      const p = pinchRef.current;
      if (p) {
        e.stopPropagation();
        const pts = [...touches.current.values()];
        if (pts.length < 2) return;
        const [a, b] = pts;
        const d = Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1]));
        const c: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        // zoom alrededor del centro inicial + desplazamiento con el centro del gesto
        setZoomAt(p.z0 * (d / p.d0), p.c0[0], p.c0[1], {
          sl: p.sl - (c[0] - p.c0[0]),
          st: p.st - (c[1] - p.c0[1]),
          z: p.z0,
        });
        return;
      }
    }
    const pan = panRef.current;
    if (!pan) return;
    e.stopPropagation();
    const el = scrollRef.current!;
    el.scrollLeft = pan.sl - (e.clientX - pan.x);
    el.scrollTop = pan.st - (e.clientY - pan.y);
  };

  const onPointerUpCapture = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touches.current.delete(e.pointerId);
      if (pinchRef.current) {
        e.stopPropagation();
        if (touches.current.size === 0) pinchRef.current = null;
      }
      return;
    }
    if (panRef.current) {
      e.stopPropagation();
      panRef.current = null;
    }
  };

  const w = width * scale;
  const h = height * scale;

  return (
    <div className="relative h-full w-full">
      <div
        ref={scrollRef}
        className="workspace-bg h-full w-full touch-none overflow-auto overscroll-none"
        onPointerDownCapture={onPointerDownCapture}
        onPointerMoveCapture={onPointerMoveCapture}
        onPointerUpCapture={onPointerUpCapture}
        onPointerCancelCapture={onPointerUpCapture}
        style={{ cursor: spaceDown ? (panRef.current ? 'grabbing' : 'grab') : cursor }}
      >
        <div className="flex min-h-full min-w-full items-center justify-center" style={{ width: w + pad * 2, height: h + pad * 2, padding: pad }}>
          <div className="relative shadow-2xl shadow-black/50" style={{ width: w, height: h }}>
            {children(scale)}
          </div>
        </div>
      </div>
      <div className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded-full bg-zinc-900/80 p-1 text-xs text-zinc-300 shadow-lg ring-1 ring-white/5 backdrop-blur">
        <button className="icon-btn" title="Alejar" onClick={() => setZoomAt(zoom / 1.25)}>
          <Minus size={14} />
        </button>
        <button className="w-11 text-center tabular-nums hover:text-white" title="Ajustar a la ventana" onClick={() => setZoom(1)}>
          {Math.round(scale * 100)}%
        </button>
        <button className="icon-btn" title="Acercar" onClick={() => setZoomAt(zoom * 1.25)}>
          <Plus size={14} />
        </button>
        <button className="icon-btn hidden sm:inline-flex" title="Ajustar a la ventana" onClick={() => setZoom(1)}>
          <Maximize size={13} />
        </button>
      </div>
    </div>
  );
}
