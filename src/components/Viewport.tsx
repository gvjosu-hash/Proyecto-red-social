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
}

/**
 * Contenedor con zoom y desplazamiento. El contenido se dibuja a resolución
 * nativa y se escala con CSS. Ctrl/⌘ + rueda = zoom; Espacio + arrastrar o
 * botón central = desplazar.
 */
export function Viewport({ width, height, children, fitKey, cursor }: ViewportProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [spaceDown, setSpaceDown] = useState(false);
  const panRef = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);

  const computeFit = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !width || !height) return;
    const pad = 48;
    setFitScale(Math.min((el.clientWidth - pad) / width, (el.clientHeight - pad) / height, 4));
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

  const zoomAt = useCallback(
    (factor: number, clientX?: number, clientY?: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = clientX ?? rect.left + rect.width / 2;
      const cy = clientY ?? rect.top + rect.height / 2;
      const ox = cx - rect.left + el.scrollLeft;
      const oy = cy - rect.top + el.scrollTop;
      setZoom((z) => {
        const nz = Math.min(16, Math.max(0.1, z * factor));
        const ratio = nz / z;
        requestAnimationFrame(() => {
          el.scrollLeft = ox * ratio - (cx - rect.left);
          el.scrollTop = oy * ratio - (cy - rect.top);
        });
        return nz;
      });
    },
    [],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (spaceDown || e.button === 1) {
      e.stopPropagation();
      e.preventDefault();
      const el = scrollRef.current!;
      panRef.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
      (e.target as Element).setPointerCapture?.(e.pointerId);
    }
  };
  const onPointerMoveCapture = (e: React.PointerEvent) => {
    const p = panRef.current;
    if (!p) return;
    e.stopPropagation();
    const el = scrollRef.current!;
    el.scrollLeft = p.sl - (e.clientX - p.x);
    el.scrollTop = p.st - (e.clientY - p.y);
  };
  const onPointerUpCapture = (e: React.PointerEvent) => {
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
        className="checker-bg-dark h-full w-full overflow-auto"
        onPointerDownCapture={onPointerDownCapture}
        onPointerMoveCapture={onPointerMoveCapture}
        onPointerUpCapture={onPointerUpCapture}
        style={{ cursor: spaceDown ? (panRef.current ? 'grabbing' : 'grab') : cursor }}
      >
        <div className="flex min-h-full min-w-full items-center justify-center p-6" style={{ width: w + 48, height: h + 48 }}>
          <div className="relative shadow-2xl shadow-black/60 ring-1 ring-white/5" style={{ width: w, height: h }}>
            {children(scale)}
          </div>
        </div>
      </div>
      <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-md border border-white/10 bg-neutral-900/90 px-1 py-1 text-xs text-neutral-300 backdrop-blur">
        <button className="icon-btn" title="Alejar" onClick={() => zoomAt(1 / 1.25)}>
          <Minus size={14} />
        </button>
        <span className="w-12 text-center tabular-nums">{Math.round(scale * 100)}%</span>
        <button className="icon-btn" title="Acercar" onClick={() => zoomAt(1.25)}>
          <Plus size={14} />
        </button>
        <button className="icon-btn" title="Ajustar a la ventana" onClick={() => setZoom(1)}>
          <Maximize size={14} />
        </button>
      </div>
    </div>
  );
}
