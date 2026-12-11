import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, User } from 'lucide-react';
import type { BrushSettings, ColorMatch, EditDoc, FaceKeypoints, MaskSettings, MaskShape, Tool, Transform, Vec2 } from './types';
import { DEFAULT_ADJUSTMENTS, DEFAULT_MATCH } from './types';
import { CanvasEditor } from './components/CanvasEditor';
import { SourceMaskEditor } from './components/SourceMaskEditor';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { ImageSlot, LayersPanel, TransformPanel } from './components/LayersPanel';
import { MaskPanel, type DetectStatus } from './components/MaskPanel';
import { ColorMatchPanel } from './components/ColorMatchPanel';
import { AdjustmentsPanel } from './components/AdjustmentsPanel';
import { BrushPanel } from './components/BrushPanel';
import { useHistory, type HistoryEntry } from './hooks/useHistory';
import { computeTransfer } from './utils/colorMath';
import { DEG, layerToBg, scalePolygon, shapeBounds } from './utils/geometry';
import {
  applyEraser,
  buildFaceLayer,
  createCanvas,
  createEraserCanvas,
  eraserDab,
  exportComposite,
  footprintStats,
  get2d,
  renderFace,
  sampleBgPatch,
  sampleLayerPatch,
  type FaceLayer,
} from './utils/imageProcessing';
import { detectFace, detectFaceNear } from './utils/faceDetection';
import { downloadBlob, loadImageFile, type LoadedImage } from './utils/imageLoader';

const DEFAULT_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, flipX: false };

function defaultEllipse(img: HTMLImageElement): MaskShape {
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const rx = Math.min(W, H) * 0.22;
  return { kind: 'ellipse', cx: W / 2, cy: H * 0.45, rx, ry: Math.min(rx * 1.32, H * 0.45), rotation: 0 };
}

function ellipseToPolygon(s: Extract<MaskShape, { kind: 'ellipse' }>, n = 40): Vec2[] {
  const c = Math.cos(s.rotation * DEG);
  const sn = Math.sin(s.rotation * DEG);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * s.rx;
    const y = Math.sin(a) * s.ry;
    return [s.cx + c * x - sn * y, s.cy + sn * x + c * y] as Vec2;
  });
}

const isTyping = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return !!el?.closest('input:not([type=range]):not([type=checkbox]), textarea, select');
};

export default function App() {
  const [bg, setBg] = useState<LoadedImage | null>(null);
  const [src, setSrc] = useState<LoadedImage | null>(null);
  const [tool, setTool] = useState<Tool>('move');
  const [mask, setMask] = useState<MaskSettings | null>(null);
  const [doc, setDoc] = useState<EditDoc>({ transform: DEFAULT_TRANSFORM, adjustments: DEFAULT_ADJUSTMENTS, match: DEFAULT_MATCH });
  const [brush, setBrush] = useState<BrushSettings>({ size: 40, hardness: 30, flow: 60 });
  const [sampleRadius, setSampleRadius] = useState(8);
  const [showOriginal, setShowOriginal] = useState(false);
  const [layer, setLayer] = useState<FaceLayer | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const [srcKeypoints, setSrcKeypoints] = useState<FaceKeypoints | null>(null);
  const [autoMargin, setAutoMargin] = useState(-4);
  const [detect, setDetect] = useState<DetectStatus>({ state: 'idle' });
  const [aligning, setAligning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const processedRef = useRef(createCanvas(1, 1));
  const finalRef = useRef(createCanvas(1, 1));
  const eraserRef = useRef<HTMLCanvasElement | null>(null);
  const bgCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const prevLayerRef = useRef<FaceLayer | null>(null);
  const needsPlacementRef = useRef(true);
  const eraserFrame = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;

  const history = useHistory();
  const { push: historyPush, reset: historyReset, current: historyCurrent } = history;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3500);
  }, []);

  const setTransform = useCallback((t: Transform) => setDoc((d) => ({ ...d, transform: t })), []);
  const setMatch = useCallback((m: ColorMatch) => setDoc((d) => ({ ...d, match: m })), []);

  // ------------------------------------------------------------------ carga
  const onBgFile = async (file: File) => {
    try {
      const img = await loadImageFile(file);
      if (bg) URL.revokeObjectURL(bg.url);
      const c = createCanvas(img.image.naturalWidth, img.image.naturalHeight);
      const ctx = get2d(c, true);
      ctx.drawImage(img.image, 0, 0);
      bgCtxRef.current = ctx;
      setBg(img);
      if (tool === 'mask' && src) setTool('move');
      if (!src) notify('Fondo cargado. Ahora sube la foto del rostro.');
      if (layer) needsPlacementRef.current = true;
    } catch (e) {
      notify((e as Error).message);
    }
  };

  const runDetection = useCallback(
    async (img: HTMLImageElement, margin: number) => {
      setDetect({ state: 'loading' });
      try {
        const kp = await detectFace(img);
        if (!kp) {
          setDetect({ state: 'error', message: 'No se encontró ningún rostro. Usa el óvalo o el lazo manual.' });
          return;
        }
        setSrcKeypoints(kp);
        setMask((m) => ({
          feather: m?.feather ?? Math.round(Math.min(img.naturalWidth, img.naturalHeight) * 0.015),
          shape: { kind: 'polygon', points: scalePolygon(kp.oval, 1 + margin / 100) },
        }));
        setDetect({ state: 'done', message: 'Rostro detectado: contorno ajustado automáticamente.' });
      } catch (e) {
        console.warn(e);
        setDetect({
          state: 'error',
          message: 'No se pudo cargar el detector facial (¿sin conexión?). Usa el óvalo o el lazo manual.',
        });
      }
    },
    [],
  );

  const onSrcFile = async (file: File) => {
    try {
      const img = await loadImageFile(file);
      if (src) URL.revokeObjectURL(src.url);
      setSrc(img);
      setSrcKeypoints(null);
      prevLayerRef.current = null;
      needsPlacementRef.current = true;
      const feather = Math.max(2, Math.round(Math.min(img.image.naturalWidth, img.image.naturalHeight) * 0.015));
      setMask({ shape: defaultEllipse(img.image), feather });
      setDoc((d) => ({ ...d, match: DEFAULT_MATCH }));
      setTool('mask');
      void runDetection(img.image, autoMargin);
    } catch (e) {
      notify((e as Error).message);
    }
  };

  // ------------------------------------------------------ capa del rostro
  useEffect(() => {
    if (!src || !mask) {
      setLayer(null);
      return;
    }
    const l = buildFaceLayer(src.image, mask);
    setLayer(l);
  }, [src, mask]);

  // Al cambiar la capa: conservar lo borrado y mantener la cara en su sitio.
  useEffect(() => {
    const prev = prevLayerRef.current;
    prevLayerRef.current = layer;
    if (!layer) {
      eraserRef.current = null;
      return;
    }
    const er = createEraserCanvas(layer.width, layer.height);
    if (prev && eraserRef.current) {
      const ctx = get2d(er, true);
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(eraserRef.current, prev.offsetX - layer.offsetX, prev.offsetY - layer.offsetY);
      // lo que queda fuera del recorte antiguo debe ser "no borrado"
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, layer.width, layer.height);
      ctx.globalCompositeOperation = 'source-over';
    }
    eraserRef.current = er;

    if (prev && !needsPlacementRef.current) {
      // el centro del recorte se desplazó en la foto origen: compensar en el fondo
      const dcx = layer.offsetX + layer.width / 2 - (prev.offsetX + prev.width / 2);
      const dcy = layer.offsetY + layer.height / 2 - (prev.offsetY + prev.height / 2);
      setDoc((d) => {
        const t = d.transform;
        const [nx, ny] = layerToBg(t, [dcx, dcy]);
        return { ...d, transform: { ...t, x: nx, y: ny } };
      });
    }
  }, [layer]);

  // Colocación inicial del rostro en el fondo
  useEffect(() => {
    if (!layer || !bg || !needsPlacementRef.current) return;
    needsPlacementRef.current = false;
    const W = bg.image.naturalWidth;
    const H = bg.image.naturalHeight;
    const t: Transform = {
      x: W / 2,
      y: H / 2,
      scale: Math.min((W * 0.3) / layer.width, (H * 0.45) / layer.height),
      rotation: 0,
      flipX: false,
    };
    const next = { ...docRef.current, transform: t };
    setDoc(next);
    historyReset({ doc: next, eraser: null });
  }, [layer, bg, historyReset]);

  // ------------------------------------------------- pipeline de color
  const transfer = useMemo(() => {
    const m = doc.match;
    if (!m.enabled || !m.source || !m.target) return null;
    return computeTransfer(m.source, m.target, m.mode, m.strength / 100);
  }, [doc.match]);

  const a = doc.adjustments;
  const pixelKey = `${a.exposure}|${a.brightness}|${a.contrast}|${a.temperature}|${a.tint}|${a.saturation}|${a.grain}|${a.grainSize}|${
    a.grain > 0 ? doc.transform.scale.toFixed(2) : 0
  }`;

  useEffect(() => {
    if (!layer) return;
    const id = requestAnimationFrame(() => {
      const d = docRef.current;
      const grainCell = Math.max(1, d.adjustments.grainSize / d.transform.scale);
      renderFace(layer, d.adjustments, transfer, grainCell, processedRef.current);
      if (eraserRef.current) applyEraser(processedRef.current, eraserRef.current, finalRef.current);
      setRenderTick((t) => t + 1);
    });
    return () => cancelAnimationFrame(id);
  }, [layer, transfer, pixelKey]);

  // ----------------------------------------------------------- historial
  const snapshotEraser = (): ImageData | null => {
    const er = eraserRef.current;
    return er ? get2d(er, true).getImageData(0, 0, er.width, er.height) : null;
  };

  // Confirmación diferida de cambios de transformación/ajustes
  useEffect(() => {
    if (!layer) return;
    const id = window.setTimeout(() => {
      const cur = historyCurrent();
      if (cur && JSON.stringify(cur.doc) === JSON.stringify(doc)) return;
      historyPush({ doc, eraser: cur?.eraser ?? null });
    }, 400);
    return () => clearTimeout(id);
  }, [doc, layer, historyCurrent, historyPush]);

  const refreshFace = () => {
    if (!eraserRef.current) return;
    applyEraser(processedRef.current, eraserRef.current, finalRef.current);
    setRenderTick((t) => t + 1);
  };

  const restoreEntry = (e: HistoryEntry | null) => {
    if (!e) return;
    setDoc(e.doc);
    const er = eraserRef.current;
    if (er) {
      const ctx = get2d(er, true);
      if (!e.eraser) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, er.width, er.height);
      } else if (e.eraser.width === er.width && e.eraser.height === er.height) {
        ctx.putImageData(e.eraser, 0, 0);
      }
      refreshFace();
    }
  };

  const undo = () => restoreEntry(history.undo());
  const redo = () => restoreEntry(history.redo());

  // ------------------------------------------------------------ borrador
  const onEraseDab = (x: number, y: number, radius: number, restore: boolean) => {
    if (!eraserRef.current) return;
    eraserDab(eraserRef.current, x, y, radius, brush.hardness / 100, (brush.flow / 100) * 0.5, restore);
    if (!eraserFrame.current) {
      eraserFrame.current = requestAnimationFrame(() => {
        eraserFrame.current = 0;
        refreshFace();
      });
    }
  };

  const onStrokeEnd = () => {
    refreshFace();
    history.push({ doc: docRef.current, eraser: snapshotEraser() });
  };

  const clearEraser = () => {
    const er = eraserRef.current;
    if (!er) return;
    const ctx = get2d(er, true);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, er.width, er.height);
    refreshFace();
    history.push({ doc: docRef.current, eraser: null });
  };

  // ---------------------------------------------------------- muestreo
  const onPickBg = (p: Vec2) => {
    if (!bgCtxRef.current) return;
    const stats = sampleBgPatch(bgCtxRef.current, p[0], p[1], sampleRadius);
    if (!stats) return;
    const m = doc.match;
    const wasGlobal = m.mode === 'global';
    setMatch({ ...m, mode: 'patch', enabled: true, target: stats, bgPoint: p, ...(wasGlobal ? { source: null, facePoint: null } : {}) });
    if (!m.source || wasGlobal) {
      if (layer) setTool('pickFace');
      notify('Muestra del fondo tomada. Ahora haz clic en la piel del rostro insertado.');
    } else notify('Igualación actualizada.');
  };

  const onPickFace = (crop: Vec2) => {
    if (!layer) return;
    const [x, y] = crop;
    if (x < 0 || y < 0 || x >= layer.width || y >= layer.height || layer.mask[Math.floor(y) * layer.width + Math.floor(x)] < 0.1) {
      notify('Haz clic dentro del rostro insertado.');
      return;
    }
    const stats = sampleLayerPatch(layer, x, y, sampleRadius / doc.transform.scale);
    if (!stats) return;
    const m = doc.match;
    const wasGlobal = m.mode === 'global';
    setMatch({
      ...m,
      mode: 'patch',
      enabled: true,
      source: stats,
      facePoint: [x + layer.offsetX, y + layer.offsetY],
      ...(wasGlobal ? { target: null, bgPoint: null } : {}),
    });
    if (!m.target || wasGlobal) {
      setTool('pickBg');
      notify('Muestra del rostro tomada. Ahora haz clic en la piel del fondo.');
    } else {
      notify('Igualación de piel aplicada.');
    }
  };

  const onGlobalMatch = () => {
    if (!layer || !bgCtxRef.current) return;
    const target = footprintStats(bgCtxRef.current, layer, doc.transform);
    if (!layer.stats || !target) {
      notify('Coloca el rostro sobre la cara del fondo para igualar automáticamente.');
      return;
    }
    setMatch({ ...doc.match, mode: 'global', enabled: true, source: layer.stats, target, bgPoint: null, facePoint: null });
    notify('Igualación global (Reinhard Lab) aplicada con la zona bajo el rostro.');
  };

  // ---------------------------------------------------- auto-alinear
  const onAutoAlign = async () => {
    if (!bg || !src || !layer) return;
    setAligning(true);
    try {
      let srcKp = srcKeypoints;
      if (!srcKp) {
        srcKp = await detectFace(src.image);
        setSrcKeypoints(srcKp);
      }
      // Buscar la cara del fondo más cercana a donde está colocado el rostro ahora
      const t0 = doc.transform;
      const approx = Math.max(layer.width, layer.height) * t0.scale;
      const bgKp = await detectFaceNear(bg.image, [t0.x, t0.y], approx);
      if (!srcKp || !bgKp) {
        notify(!srcKp ? 'No se detectó rostro en la foto origen.' : 'No se detectó rostro en el fondo.');
        return;
      }
      const cx = layer.offsetX + layer.width / 2;
      const cy = layer.offsetY + layer.height / 2;
      const sL: Vec2 = [srcKp.leftEye[0] - cx, srcKp.leftEye[1] - cy];
      const sR: Vec2 = [srcKp.rightEye[0] - cx, srcKp.rightEye[1] - cy];
      const u: Vec2 = [sR[0] - sL[0], sR[1] - sL[1]];
      const v: Vec2 = [bgKp.rightEye[0] - bgKp.leftEye[0], bgKp.rightEye[1] - bgKp.leftEye[1]];
      const scale = Math.hypot(...v) / Math.max(1e-3, Math.hypot(...u));
      const rotation = (Math.atan2(v[1], v[0]) - Math.atan2(u[1], u[0])) / DEG;
      const midS: Vec2 = [(sL[0] + sR[0]) / 2, (sL[1] + sR[1]) / 2];
      const midT: Vec2 = [(bgKp.leftEye[0] + bgKp.rightEye[0]) / 2, (bgKp.leftEye[1] + bgKp.rightEye[1]) / 2];
      const base: Transform = { x: 0, y: 0, scale, rotation, flipX: false };
      const off = layerToBg(base, midS);
      setTransform({ ...base, x: midT[0] - off[0], y: midT[1] - off[1] });
      notify('Rostro alineado con los ojos de la cara del fondo más cercana.');
    } catch (e) {
      console.warn(e);
      notify('No se pudo cargar el detector facial. Alinea manualmente.');
    } finally {
      setAligning(false);
    }
  };

  // ------------------------------------------------------- máscara
  const setMaskShape = (shape: MaskShape) => setMask((m) => (m ? { ...m, shape } : m));

  const onMaskKind = (kind: 'ellipse' | 'polygon') => {
    if (!mask || mask.shape.kind === kind) return;
    if (kind === 'polygon' && mask.shape.kind === 'ellipse') setMaskShape({ kind: 'polygon', points: ellipseToPolygon(mask.shape) });
    if (kind === 'ellipse') {
      const b = shapeBounds(mask.shape);
      setMaskShape({ kind: 'ellipse', cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, rx: (b.x1 - b.x0) / 2, ry: (b.y1 - b.y0) / 2, rotation: 0 });
    }
  };

  const onAutoMargin = (v: number) => {
    setAutoMargin(v);
    if (srcKeypoints) setMaskShape({ kind: 'polygon', points: scalePolygon(srcKeypoints.oval, 1 + v / 100) });
  };

  // ----------------------------------------------------------- export
  const onExport = async (format: 'png' | 'jpg', quality: number) => {
    if (!bg) return;
    setExporting(true);
    try {
      const blob = await exportComposite(
        bg.image,
        layer ? finalRef.current : null,
        doc.transform,
        doc.adjustments,
        format === 'png' ? 'image/png' : 'image/jpeg',
        quality,
      );
      const base = bg.name.replace(/\.[^.]+$/, '');
      downloadBlob(blob, `${base}-faceblend.${format}`);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  // ------------------------------------------------------------ teclado
  const keyHandler = useRef<(e: KeyboardEvent, down: boolean) => void>(() => {});
  keyHandler.current = (e, down) => {
    if (isTyping(e)) return;
    if (e.key === '\\') {
      e.preventDefault();
      setShowOriginal(down);
      return;
    }
    if (!down) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (mod) return;
    const t = doc.transform;
    const step = e.shiftKey ? 10 : 1;
    switch (e.key) {
      case 'v':
      case 'V':
        setTool('move');
        break;
      case 'm':
      case 'M':
        if (src) setTool('mask');
        break;
      case 'e':
      case 'E':
      case 'b':
      case 'B':
        if (layer) setTool('eraser');
        break;
      case 'i':
      case 'I':
        if (bg) setTool('pickBg');
        break;
      case 'o':
      case 'O':
        if (layer) setTool('pickFace');
        break;
      case 'h':
      case 'H':
        if (layer) setTransform({ ...t, flipX: !t.flipX });
        break;
      case '[':
        setBrush((b) => ({ ...b, size: Math.max(2, Math.round(b.size / 1.15)) }));
        break;
      case ']':
        setBrush((b) => ({ ...b, size: Math.min(400, Math.round(b.size * 1.15) + 1) }));
        break;
      case 'Escape':
        if (tool !== 'mask') setTool('move');
        break;
      default:
        if (!layer || tool === 'mask') return;
        if (e.key === 'ArrowLeft') setTransform({ ...t, x: t.x - step });
        else if (e.key === 'ArrowRight') setTransform({ ...t, x: t.x + step });
        else if (e.key === 'ArrowUp') setTransform({ ...t, y: t.y - step });
        else if (e.key === 'ArrowDown') setTransform({ ...t, y: t.y + step });
        else if (e.key === '+' || e.key === '=') setTransform({ ...t, scale: t.scale * (e.shiftKey ? 1.1 : 1.01) });
        else if (e.key === '-' || e.key === '_') setTransform({ ...t, scale: t.scale / (e.shiftKey ? 1.1 : 1.01) });
        else if (e.key === ',' || e.key === '<') setTransform({ ...t, rotation: t.rotation - (e.shiftKey ? 5 : 0.5) });
        else if (e.key === '.' || e.key === '>') setTransform({ ...t, rotation: t.rotation + (e.shiftKey ? 5 : 0.5) });
        else return;
        e.preventDefault();
    }
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => keyHandler.current(e, true);
    const u = (e: KeyboardEvent) => keyHandler.current(e, false);
    window.addEventListener('keydown', d);
    window.addEventListener('keyup', u);
    return () => {
      window.removeEventListener('keydown', d);
      window.removeEventListener('keyup', u);
    };
  }, []);

  // ------------------------------------------------------------- vista
  const hasFace = !!layer;
  const editingMask = tool === 'mask' && !!src && !!mask;
  const srcMax = src ? Math.min(src.image.naturalWidth, src.image.naturalHeight) : 100;
  const facePointCrop: Vec2 | null =
    doc.match.facePoint && layer ? [doc.match.facePoint[0] - layer.offsetX, doc.match.facePoint[1] - layer.offsetY] : null;

  const hint: Record<Tool, string> = {
    move: 'Mover: arrastra el rostro · esquinas = escala · círculo = rotar · Ctrl+rueda = zoom · Espacio+arrastrar = desplazar',
    mask: 'Recorte: define la zona del rostro en la foto origen · pulsa V para volver a la composición',
    eraser: 'Borrador: pinta para ocultar bordes sobrantes · Alt = restaurar · [ ] = tamaño',
    pickBg: 'Cuentagotas FONDO: haz clic en una zona de piel bien iluminada de la escena',
    pickFace: 'Cuentagotas ROSTRO: haz clic en la piel equivalente del rostro insertado',
  };

  return (
    <div className="flex h-full flex-col bg-neutral-950 text-neutral-200">
      <TopBar
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={undo}
        onRedo={redo}
        comparing={showOriginal}
        onCompare={setShowOriginal}
        canExport={!!bg}
        onExport={onExport}
        exporting={exporting}
        bgInfo={bg ? `${bg.image.naturalWidth} × ${bg.image.naturalHeight} px` : null}
      />
      <div className="flex min-h-0 flex-1">
        <Toolbar
          tool={tool}
          onTool={(t) => (t === 'mask' && !src ? notify('Primero sube la foto del rostro.') : setTool(t))}
          onFlip={() => setTransform({ ...doc.transform, flipX: !doc.transform.flipX })}
          hasFace={hasFace}
        />
        <main className="relative min-w-0 flex-1 bg-neutral-950">
          {editingMask ? (
            <SourceMaskEditor src={src!.image} srcKey={src!.url} shape={mask!.shape} feather={mask!.feather} onChange={setMaskShape} />
          ) : bg ? (
            <CanvasEditor
              bg={bg.image}
              bgKey={bg.url}
              face={layer ? finalRef.current : null}
              renderTick={renderTick}
              transform={doc.transform}
              adjustments={doc.adjustments}
              showOriginal={showOriginal}
              tool={tool}
              brush={brush}
              sampleRadius={sampleRadius}
              bgPoint={doc.match.bgPoint}
              facePoint={facePointCrop}
              onTransform={setTransform}
              onTransformEnd={() => {}}
              onEraseDab={onEraseDab}
              onStrokeEnd={onStrokeEnd}
              onPickBg={onPickBg}
              onPickFace={onPickFace}
            />
          ) : (
            <EmptyState onBgFile={onBgFile} onSrcFile={onSrcFile} src={src} />
          )}
          {editingMask && (
            <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-sky-500/30 bg-neutral-900/90 px-3 py-1 text-[11px] text-sky-300 backdrop-blur">
              Editando recorte en la foto origen ·{' '}
              <button className="underline hover:text-white" onClick={() => setTool('move')}>
                volver a la composición (V)
              </button>
            </div>
          )}
          {toast && (
            <div className="pointer-events-none absolute bottom-12 left-1/2 -translate-x-1/2 rounded-md border border-white/10 bg-neutral-800/95 px-3 py-2 text-xs text-neutral-100 shadow-xl">
              {toast}
            </div>
          )}
        </main>
        <aside className="w-72 shrink-0 overflow-y-auto border-l border-white/5 bg-neutral-900 xl:w-80">
          <LayersPanel
            bgThumb={bg?.url ?? null}
            bgName={bg?.name ?? null}
            srcThumb={src?.url ?? null}
            srcName={src?.name ?? null}
            onBgFile={onBgFile}
            onSrcFile={onSrcFile}
          />
          <MaskPanel
            mask={mask}
            onFeather={(v) => setMask((m) => (m ? { ...m, feather: v } : m))}
            onKind={onMaskKind}
            onEllipse={(patch) => mask?.shape.kind === 'ellipse' && setMaskShape({ ...mask.shape, ...patch })}
            onDetect={() => src && runDetection(src.image, autoMargin)}
            detect={detect}
            autoMargin={autoMargin}
            onAutoMargin={onAutoMargin}
            hasAuto={!!srcKeypoints}
            maxFeather={Math.max(10, Math.round(srcMax * 0.08))}
            onEditMask={() => src && setTool('mask')}
            editing={editingMask}
          />
          <ColorMatchPanel
            match={doc.match}
            tool={tool}
            hasFace={hasFace && !!bg}
            hasBg={!!bg}
            sampleRadius={sampleRadius}
            onSampleRadius={setSampleRadius}
            onTool={setTool}
            onChange={setMatch}
            onGlobal={onGlobalMatch}
            onReset={() => setMatch(DEFAULT_MATCH)}
          />
          <AdjustmentsPanel value={doc.adjustments} disabled={!hasFace} onChange={(adj) => setDoc((d) => ({ ...d, adjustments: adj }))} />
          <TransformPanel
            transform={doc.transform}
            disabled={!hasFace || !bg}
            onChange={setTransform}
            onCenter={() => bg && setTransform({ ...doc.transform, x: bg.image.naturalWidth / 2, y: bg.image.naturalHeight / 2 })}
            onAutoAlign={onAutoAlign}
            aligning={aligning}
          />
          <BrushPanel brush={brush} onChange={setBrush} onClear={clearEraser} disabled={!hasFace} />
        </aside>
      </div>
      <footer className="flex h-6 shrink-0 items-center justify-between border-t border-white/5 bg-neutral-900 px-3 text-[11px] text-neutral-500">
        <span className="truncate">{hint[tool]}</span>
        <span className="hidden md:inline">Las imágenes nunca salen de tu navegador</span>
      </footer>
    </div>
  );
}

function EmptyState({ onBgFile, onSrcFile, src }: { onBgFile: (f: File) => void; onSrcFile: (f: File) => void; src: LoadedImage | null }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-lg space-y-4 text-center">
        <h1 className="text-xl font-semibold text-neutral-100">Montaje facial con igualación de piel</h1>
        <p className="text-sm text-neutral-400">
          Sube la escena destino y la foto con el rostro. Todo el procesamiento ocurre en tu navegador.
        </p>
        <div className="space-y-2 text-left">
          <ImageSlot
            label="1 · Fondo / Escena"
            hint="Arrastra aquí o haz clic para elegir"
            icon={<ImagePlus size={18} />}
            thumb={null}
            name={null}
            onFile={onBgFile}
          />
          <ImageSlot
            label="2 · Rostro"
            hint="La cara que quieres insertar"
            icon={<User size={18} />}
            thumb={src?.url ?? null}
            name={src?.name ?? null}
            onFile={onSrcFile}
          />
        </div>
      </div>
    </div>
  );
}
