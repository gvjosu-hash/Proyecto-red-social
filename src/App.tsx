import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Images, Loader2, Sparkles } from 'lucide-react';
import type {
  BrushSettings,
  ColorMatch,
  EditDoc,
  FaceKeypoints,
  MaskSettings,
  MaskShape,
  PanelTab,
  PrecisionSettings,
  SourcePhoto,
  Tool,
  Transform,
  Vec2,
} from './types';
import { DEFAULT_ADJUSTMENTS, DEFAULT_MATCH, DEFAULT_WARP } from './types';
import { CanvasEditor } from './components/CanvasEditor';
import { SourceMaskEditor } from './components/SourceMaskEditor';
import { Toolbar } from './components/Toolbar';
import { TopBar, type ExportFormat } from './components/TopBar';
import { ImagePicker, PhotosPanel } from './components/PhotosPanel';
import { MaskPanel, type DetectStatus } from './components/MaskPanel';
import { ColorMatchPanel } from './components/ColorMatchPanel';
import { AdjustmentsPanel } from './components/AdjustmentsPanel';
import { BrushPanel } from './components/BrushPanel';
import { TabBar } from './components/PanelTabs';
import { ShapePanel } from './components/ShapePanel';
import { computeWarpMesh, renderWarp, type WarpMesh } from './utils/warp';
import { applyBlend, computeBlendField, estimateSceneBlur, type BlendField } from './utils/blend';
import { buildFaceModel, modelLayer, renderModel, type FaceModel } from './utils/faceModel';
import { ModelCard, type ModelState } from './components/ModelCard';
import { buildKeepMask, buildSceneHairOverlay, buildSceneOcclusion, headRegion, segmentRegion, type SegMask } from './utils/segmentation';
import { useHistory, type HistoryEntry } from './hooks/useHistory';
import { useMediaQuery } from './hooks/useMediaQuery';
import { computeTransfer } from './utils/colorMath';
import { DEG, alignTwoPoints, layerToBg, scalePolygon, shapeBounds } from './utils/geometry';
import {
  applyEraser,
  buildFaceLayer,
  createCanvas,
  createEraserCanvas,
  cropToSource,
  eraserDab,
  exportComposite,
  footprintStats,
  get2d,
  remapEraser,
  renderFace,
  sampleBgPatch,
  sampleLayerPatch,
  sourceToLayer,
  type FaceLayer,
} from './utils/imageProcessing';
import { analyzeFace, detectFace, detectFaceNear, detectSceneFace, matchScore } from './utils/faceDetection';
import { downloadBlob, loadImageFile, type LoadedImage } from './utils/imageLoader';

const DEFAULT_TRANSFORM: Transform = { x: 0, y: 0, scale: 1, rotation: 0, flipX: false };
const AUTO_MATCH_STRENGTH = 80;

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

let idSeq = 0;
const newId = () => `src-${Date.now().toString(36)}-${idSeq++}`;

/** Transformación que coloca los ojos de la foto sobre los ojos de la cara de la escena. */
function alignToFace(layer: FaceLayer, src: FaceKeypoints, dst: FaceKeypoints, mirror: boolean): Transform {
  const a1 = sourceToLayer(layer, src.leftEye);
  const a2 = sourceToLayer(layer, src.rightEye);
  // volteada: el ojo derecho del sujeto pasa al otro lado
  return mirror ? alignTwoPoints(a1, a2, dst.rightEye, dst.leftEye, true) : alignTwoPoints(a1, a2, dst.leftEye, dst.rightEye, false);
}

interface EraserRecord {
  canvas: HTMLCanvasElement;
  offsetX: number;
  offsetY: number;
  k: number;
}

interface PendingAlign {
  sourceId: string;
  bgKp: FaceKeypoints;
  mirror: boolean;
  matchColor: boolean;
}

export default function App() {
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [bg, setBg] = useState<LoadedImage | null>(null);
  const [sources, setSources] = useState<SourcePhoto[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tool, setToolState] = useState<Tool>('move');
  const [tab, setTabState] = useState<PanelTab>('photos');
  const [sheetOpen, setSheetOpen] = useState(true);
  const [doc, setDoc] = useState<EditDoc>({ transform: DEFAULT_TRANSFORM, adjustments: DEFAULT_ADJUSTMENTS, match: DEFAULT_MATCH, warp: DEFAULT_WARP });
  const [brush, setBrush] = useState<BrushSettings>({ size: 40, hardness: 30, flow: 60 });
  const [restoreMode, setRestoreMode] = useState(false);
  const [sampleRadius, setSampleRadius] = useState(8);
  const [showOriginal, setShowOriginal] = useState(false);
  const [layer, setLayer] = useState<FaceLayer | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  /** cambia cada vez que el lienzo base del rostro (color + borrador + forma) se redibuja */
  const [baseTick, setBaseTick] = useState(0);
  const [fieldTick, setFieldTick] = useState(0);
  const [autoMargin, setAutoMargin] = useState(-4);
  const [busy, setBusy] = useState<null | 'best' | 'align' | 'compose'>(null);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  /** cara detectada en la escena (para alinear y adaptar la forma) */
  const [sceneFace, setSceneFace] = useState<FaceKeypoints | null>(null);
  const [showOutline, setShowOutline] = useState(false);
  const [detectingScene, setDetectingScene] = useState(false);
  const [sceneSeg, setSceneSeg] = useState<SegMask | null>(null);
  const [precision, setPrecision] = useState<PrecisionSettings>({ hair: true, background: true, sceneHair: true });
  /** modelo 3D de tu cara construido a partir de todas tus fotos */
  const [faceModel, setFaceModel] = useState<FaceModel | null>(null);
  const [modelState, setModelState] = useState<ModelState>('idle');
  const [modelProgress, setModelProgress] = useState<[number, number] | null>(null);
  const [useModel, setUseModel] = useState(true);

  const active = sources.find((s) => s.id === activeId) ?? null;

  const processedRef = useRef(createCanvas(1, 1));
  const finalRef = useRef(createCanvas(1, 1));
  const warpedRef = useRef(createCanvas(1, 1));
  const blendedRef = useRef(createCanvas(1, 1));
  const blendScratchRef = useRef(createCanvas(1, 1));
  const fieldRef = useRef<BlendField | null>(null);
  const meshRef = useRef<WarpMesh | null>(null);
  const eraserRef = useRef<HTMLCanvasElement | null>(null);
  const erasersRef = useRef(new Map<string, EraserRecord>());
  const bgCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const prevLayerRef = useRef<FaceLayer | null>(null);
  const layerRef = useRef<FaceLayer | null>(null);
  layerRef.current = layer;
  const needsPlacementRef = useRef(true);
  const autoComposeRef = useRef(false);
  const pendingAlignRef = useRef<PendingAlign | null>(null);
  const eraserFrame = useRef(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const bgRef = useRef(bg);
  bgRef.current = bg;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const history = useHistory();
  const { push: historyPush, reset: historyReset, current: historyCurrent } = history;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3200);
  }, []);

  const setTransform = useCallback((t: Transform) => setDoc((d) => ({ ...d, transform: t })), []);
  const setMatch = useCallback((m: ColorMatch) => setDoc((d) => ({ ...d, match: m })), []);
  const updateSource = useCallback(
    (id: string, patch: Partial<SourcePhoto>) => setSources((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s))),
    [],
  );

  // ------------------------------------------------ herramientas y pestañas
  const setTool = useCallback(
    (t: Tool) => {
      setToolState(t);
      if (t === 'mask') setTabState('mask');
      else if (t === 'eraser') setTabState('brush');
      else if (t === 'pickBg' || t === 'pickFace') {
        setTabState('skin');
        if (isMobile) setSheetOpen(false); // más espacio para tocar la piel
      } else setTabState((tb) => (tb === 'mask' || tb === 'brush' ? 'photos' : tb));
    },
    [isMobile],
  );

  const selectTab = (t: PanelTab) => {
    if (isMobile && t === tab) {
      setSheetOpen((o) => !o);
      return;
    }
    setTabState(t);
    setSheetOpen(true);
    if (t === 'mask') setToolState(active ? 'mask' : 'move');
    else if (t === 'brush') setToolState(layer ? 'eraser' : 'move');
    else if (t !== 'skin' || tool === 'mask' || tool === 'eraser') setToolState('move');
  };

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
      setSceneFace(null);
      erasersRef.current.delete('model');
      if (tool === 'mask') setTool('move');
      needsPlacementRef.current = true;
      autoComposeRef.current = true;
      setDoc((d) => ({ ...d, match: DEFAULT_MATCH }));
      if (!sourcesRef.current.length) notify('Escena lista. Ahora añade varias fotos tuyas.');
    } catch (e) {
      notify((e as Error).message);
    }
  };

  /** Detecta el rostro de una foto y ajusta su recorte. */
  const detectSource = useCallback(
    async (id: string, margin: number) => {
      const s = sourcesRef.current.find((x) => x.id === id);
      if (!s) return;
      updateSource(id, { detect: 'loading' });
      try {
        const kp = await detectFace(s.image);
        if (!kp) {
          updateSource(id, { detect: 'error' });
          return;
        }
        const analysis = analyzeFace(s.image, kp);
        setSources((list) =>
          list.map((x) =>
            x.id === id
              ? {
                  ...x,
                  detect: 'done',
                  keypoints: kp,
                  analysis,
                  segState: 'loading',
                  // difuminado proporcional al tamaño de la cara (~7 % de su ancho):
                  // una transición estrecha es lo que hace que se note el recorte
                  mask: { ...x.mask, feather: autoFeather(kp.oval), shape: { kind: 'polygon', points: scalePolygon(kp.oval, 1 + margin / 100) } },
                }
              : x,
          ),
        );
        // Segmentación pelo/fondo para afinar el recorte (no bloquea la composición)
        segmentRegion(s.image, headRegion(kp, s.image.naturalWidth, s.image.naturalHeight))
          .then((seg) => updateSource(id, { seg, segState: seg ? 'done' : 'error' }))
          .catch((e) => {
            console.warn(e);
            updateSource(id, { segState: 'error' });
          });
      } catch (e) {
        console.warn(e);
        updateSource(id, { detect: 'error' });
      }
    },
    [updateSource],
  );

  const onAddFiles = async (files: File[]) => {
    const loaded: SourcePhoto[] = [];
    for (const f of files) {
      try {
        const img = await loadImageFile(f);
        const feather = Math.max(2, Math.round(Math.min(img.image.naturalWidth, img.image.naturalHeight) * 0.015));
        loaded.push({
          id: newId(),
          image: img.image,
          url: img.url,
          name: img.name,
          mask: { shape: defaultEllipse(img.image), feather },
          keypoints: null,
          analysis: null,
          detect: 'loading',
          score: null,
          mirror: false,
          seg: null,
          segState: 'idle',
        });
      } catch (e) {
        notify((e as Error).message);
      }
    }
    if (!loaded.length) return;
    const first = !sourcesRef.current.length;
    sourcesRef.current = [...sourcesRef.current, ...loaded];
    setSources(sourcesRef.current);
    if (first) {
      setActiveId(loaded[0].id);
      needsPlacementRef.current = true;
    }
    autoComposeRef.current = true;
    notify(loaded.length > 1 ? `Analizando ${loaded.length} fotos…` : 'Analizando la foto…');
    for (const s of loaded) await detectSource(s.id, autoMargin);
  };

  const onRemoveSource = (id: string) => {
    const s = sources.find((x) => x.id === id);
    if (s) URL.revokeObjectURL(s.url);
    erasersRef.current.delete(id);
    const rest = sources.filter((x) => x.id !== id);
    setSources(rest);
    if (id === activeId) setActiveId(rest[0]?.id ?? null);
    if (!rest.length) {
      needsPlacementRef.current = true;
      setTool('move');
    }
  };

  // ------------------------------------------------- precisión del recorte
  const activeSeg = active?.seg ?? null;
  const activeKpForSeg = active?.keypoints ?? null;
  const activeImage = active?.image ?? null;
  /** máscara "qué conservar" de tu foto (sin el pelo de la frente ni el fondo) */
  const keepMask = useMemo(
    () =>
      activeSeg && activeKpForSeg && (precision.hair || precision.background)
        ? buildKeepMask(activeSeg, activeKpForSeg, { hair: precision.hair, background: precision.background }, activeImage)
        : null,
    [activeSeg, activeKpForSeg, precision.hair, precision.background, activeImage],
  );

  // Segmentar la cara de la escena para respetar su pelo
  useEffect(() => {
    setSceneSeg(null);
    if (!sceneFace || !bg) return;
    let alive = true;
    segmentRegion(bg.image, headRegion(sceneFace, bg.image.naturalWidth, bg.image.naturalHeight))
      .then((seg) => alive && setSceneSeg(seg))
      .catch((e) => console.warn(e));
    return () => {
      alive = false;
    };
  }, [sceneFace, bg]);

  const hairOverlay = useMemo(
    () => (precision.sceneHair && sceneSeg && sceneFace && bg ? buildSceneHairOverlay(bg.image, sceneSeg, sceneFace) : null),
    [precision.sceneHair, sceneSeg, sceneFace, bg],
  );
  /** pelo y fondo de la escena: no sirven de referencia para fundir el borde */
  const sceneOcclusion = useMemo(() => (sceneSeg ? buildSceneOcclusion(sceneSeg) : hairOverlay), [sceneSeg, hairOverlay]);

  // ------------------------------------------------------ capa del rostro
  const maxLayerDim = isMobile ? 1024 : 1400;
  // -------------------------------------------------------- modelo 3D
  const analyzing = sources.some((s) => s.detect === 'loading' || s.segState === 'loading');
  const modelSig =
    sources
      .filter((s) => s.keypoints)
      .map((s) => `${s.id}:${s.seg ? 1 : 0}`)
      .join('|') + `|${precision.hair}${precision.background}`;
  useEffect(() => {
    if (!useModel) return;
    if (!sourcesRef.current.length) {
      setFaceModel(null);
      setModelState('idle');
      return;
    }
    setModelState('building');
    if (analyzing) return;
    const usable = sourcesRef.current.filter((s) => s.keypoints);
    if (!usable.length) {
      setFaceModel(null);
      setModelState('error');
      return;
    }
    let cancelled = false;
    const id = window.setTimeout(async () => {
      try {
        const photos = usable.map((s) => ({
          image: s.image,
          kp: s.keypoints!,
          keep:
            s.seg && (precision.hair || precision.background)
              ? // sin el filtro de mechones: en el modelo borraría parte de las cejas
                buildKeepMask(s.seg, s.keypoints!, { hair: precision.hair, background: precision.background })
              : null,
        }));
        const m = await buildFaceModel(photos, {
          size: isMobile ? 768 : 1024,
          onProgress: (d, t) => !cancelled && setModelProgress([d, t]),
        });
        if (cancelled) return;
        setFaceModel(m);
        setModelState(m ? 'ready' : 'error');
        if (m) notify(bgRef.current ? 'Modelo de tu cara listo: aplicándolo a la escena…' : 'Modelo de tu cara listo. Ahora elige la escena.');
      } catch (e) {
        console.warn(e);
        if (!cancelled) setModelState('error');
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [useModel, modelSig, analyzing, isMobile, notify, precision.hair, precision.background]);

  /** 0..100: cuánto conserva el modelo tus proporciones frente a las de la escena */
  const [modelFidelity, setModelFidelity] = useState(65);
  const modelActive = useModel && modelState === 'ready' && !!faceModel && !!sceneFace && !!bg && (sceneFace.z?.length ?? 0) >= 468;

  // Cara de la escena (en 3D) para aplicar el modelo
  useEffect(() => {
    if (!useModel || modelState !== 'ready' || !bg || sceneFace) return;
    let cancelled = false;
    setBusy('compose');
    detectSceneFace(bg.image)
      .then((kp) => {
        if (cancelled) return;
        if (kp) setSceneFace(kp);
        else notify('No encontré una cara en la escena. Desactiva el modelo 3D para colocar tu foto a mano.');
      })
      .catch((e) => {
        console.warn(e);
        if (!cancelled) notify('El detector facial no está disponible.');
      })
      .finally(() => !cancelled && setBusy(null));
    return () => {
      cancelled = true;
      setBusy(null);
    };
  }, [useModel, modelState, bg, sceneFace, notify]);

  // Capa desde el modelo: tu cara envuelta sobre la geometría de la cara de la escena
  useEffect(() => {
    if (!modelActive || !faceModel || !sceneFace || !bg) return;
    const id = window.setTimeout(() => {
      const r = renderModel(faceModel, sceneFace, bg.image.naturalWidth, bg.image.naturalHeight, maxLayerDim, modelFidelity / 100, bg.image);
      if (!r) {
        notify('No se pudo aplicar el modelo a esta cara.');
        return;
      }
      setLayer(modelLayer(r));
    }, 120);
    return () => clearTimeout(id);
  }, [modelActive, faceModel, sceneFace, bg, maxLayerDim, notify, modelFidelity]);

  useEffect(() => {
    if (modelActive) return;
    if (!active) {
      setLayer(null);
      return;
    }
    setLayer(buildFaceLayer(active.image, active.mask, active.id, maxLayerDim, keepMask));
  }, [active?.id, active?.image, active?.mask, maxLayerDim, keepMask, modelActive]);

  /** Aplica una alineación con la cara de la escena (y opcionalmente iguala el tono). */
  const applyAlignment = useCallback(
    (l: FaceLayer, srcKp: FaceKeypoints, bgKp: FaceKeypoints, mirror: boolean, matchColor: boolean) => {
      const t = alignToFace(l, srcKp, bgKp, mirror);
      needsPlacementRef.current = false;
      let match = docRef.current.match;
      if (matchColor && bgCtxRef.current) {
        const target = footprintStats(bgCtxRef.current, l, t);
        if (target && l.stats)
          match = { ...DEFAULT_MATCH, mode: 'global', enabled: true, strength: AUTO_MATCH_STRENGTH, source: l.stats, target };
      }
      const next = { ...docRef.current, transform: t, match };
      setDoc(next);
      return next;
    },
    [],
  );

  // Al cambiar la capa: conservar lo borrado, mantener la cara en su sitio y
  // —si se cambió de foto— alinear la nueva donde estaba la anterior.
  useEffect(() => {
    const prev = prevLayerRef.current;
    prevLayerRef.current = layer;
    if (!layer) {
      eraserRef.current = null;
      return;
    }
    const stored = erasersRef.current.get(layer.sourceId);
    const er = stored ? remapEraser(stored, layer) : createEraserCanvas(layer.width, layer.height);
    erasersRef.current.set(layer.sourceId, { canvas: er, offsetX: layer.offsetX, offsetY: layer.offsetY, k: layer.k });
    eraserRef.current = er;

    if (layer.place) {
      // capa del modelo 3D: ya está en su sitio exacto; igualar el tono con la cara original
      needsPlacementRef.current = false;
      const t = layer.place;
      let match = { ...DEFAULT_MATCH };
      if (bgCtxRef.current && layer.stats) {
        const target = footprintStats(bgCtxRef.current, layer, t);
        if (target) match = { ...DEFAULT_MATCH, mode: 'global', enabled: true, strength: AUTO_MATCH_STRENGTH, source: layer.stats, target };
      }
      const next = { ...docRef.current, transform: t, match };
      setDoc(next);
      historyReset({ doc: next, eraser: null });
      return;
    }

    const kpOf = (id: string) => sourcesRef.current.find((s) => s.id === id)?.keypoints ?? null;

    const pending = pendingAlignRef.current;
    if (pending && pending.sourceId === layer.sourceId) {
      pendingAlignRef.current = null;
      const kp = kpOf(layer.sourceId);
      if (kp) {
        applyAlignment(layer, kp, pending.bgKp, pending.mirror, pending.matchColor);
        return;
      }
    }
    if (!prev || needsPlacementRef.current || !bgRef.current) return;
    const t0 = docRef.current.transform;

    if (prev.sourceId === layer.sourceId) {
      // misma foto, otro recorte: el mismo punto de la foto debe quedar en el mismo sitio
      const center: Vec2 = [layer.offsetX + layer.width / (2 * layer.k), layer.offsetY + layer.height / (2 * layer.k)];
      const [x, y] = layerToBg(t0, sourceToLayer(prev, center));
      setTransform({ ...t0, x, y, scale: (t0.scale * prev.k) / layer.k });
      return;
    }

    // Otra foto: llevar sus ojos a donde estaban los de la anterior
    const oldKp = kpOf(prev.sourceId);
    const newKp = kpOf(layer.sourceId);
    let t: Transform;
    if (oldKp && newKp) {
      const bA = layerToBg(t0, sourceToLayer(prev, oldKp.leftEye));
      const bB = layerToBg(t0, sourceToLayer(prev, oldKp.rightEye));
      t = alignTwoPoints(sourceToLayer(layer, newKp.leftEye), sourceToLayer(layer, newKp.rightEye), bA, bB, t0.flipX);
    } else {
      t = { ...t0, scale: (t0.scale * prev.height) / layer.height };
    }
    const m = docRef.current.match;
    let match = m;
    if (m.mode === 'global' && m.target && layer.stats) match = { ...m, source: layer.stats };
    else if (m.mode === 'patch' && m.source) match = { ...m, source: null, facePoint: null };
    setDoc((d) => ({ ...d, transform: t, match }));
  }, [layer, applyAlignment, setTransform, historyReset]);

  // Colocación inicial (si no hay alineación automática)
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

  // ----------------------------------- elegir la mejor foto y componer solo
  /**
   * Busca la cara de la escena, puntúa cada foto por pose y luz, activa la
   * mejor (volteándola si encaja mejor así), la alinea por los ojos y opcionalmente iguala el tono.
   */
  const composeBest = useCallback(
    async (opts: { near: boolean; matchColor: boolean; onlyActive?: boolean }) => {
      const b = bgRef.current;
      const list = sourcesRef.current;
      if (!b || !list.length) return;
      const l = layerRef.current;
      const t = docRef.current.transform;
      const bgKp =
        opts.near && l && !needsPlacementRef.current
          ? await detectFaceNear(b.image, [t.x, t.y], Math.max(l.width, l.height) * t.scale)
          : await detectSceneFace(b.image);
      if (!bgKp) {
        notify('No encontré una cara en la escena. Coloca tu rostro a mano y pulsa "Alinear".');
        return false;
      }
      setSceneFace(bgKp);
      const bgAnalysis = analyzeFace(b.image, bgKp);
      const scored = list.map((s) => (s.analysis ? { id: s.id, ...matchScore(s.analysis, bgAnalysis) } : { id: s.id, score: null, mirror: false }));
      if (!opts.onlyActive) setSources((cur) => cur.map((s) => ({ ...s, ...(scored.find((x) => x.id === s.id) ?? {}) })));

      const candidates = scored.filter((s) => s.score !== null && list.find((x) => x.id === s.id)?.keypoints);
      const pick = opts.onlyActive
        ? candidates.find((c) => c.id === activeIdRef.current)
        : candidates.sort((a, c) => (c.score ?? 0) - (a.score ?? 0))[0];
      if (!pick) {
        notify('No se detectó la cara en tus fotos. Ajusta el recorte a mano.');
        return false;
      }
      const mirror = opts.onlyActive ? t.flipX : pick.mirror;
      const srcKp = list.find((x) => x.id === pick.id)!.keypoints!;
      if (l && l.sourceId === pick.id) {
        const next = applyAlignment(l, srcKp, bgKp, mirror, opts.matchColor);
        historyPush({ doc: next, eraser: historyCurrent()?.eraser ?? null });
      } else {
        pendingAlignRef.current = { sourceId: pick.id, bgKp, mirror, matchColor: opts.matchColor };
        setActiveId(pick.id);
      }
      return pick;
    },
    [applyAlignment, notify, historyPush, historyCurrent],
  );
  // Composición automática cuando hay escena + fotos analizadas
  useEffect(() => {
    if (useModel && modelState !== 'error') return; // con el modelo 3D no se elige una sola foto
    if (!autoComposeRef.current || !bg || !sources.length || sources.some((s) => s.detect === 'loading')) return;
    if (!sources.some((s) => s.keypoints)) {
      autoComposeRef.current = false;
      return;
    }
    autoComposeRef.current = false;
    setBusy('compose');
    composeBest({ near: false, matchColor: true })
      .then((pick) => {
        if (pick && typeof pick === 'object')
          notify(sources.length > 1 ? `Elegí la foto que mejor encaja (${pick.score}%) y la alineé.` : 'Rostro alineado y tono igualado.');
      })
      .catch((e) => {
        console.warn(e);
        notify('El detector facial no está disponible: coloca el rostro a mano.');
      })
      .finally(() => setBusy(null));
  }, [bg, sources, composeBest, notify, useModel, modelState]);

  const onBest = async () => {
    setBusy('best');
    try {
      const pick = await composeBest({ near: true, matchColor: true });
      if (pick && typeof pick === 'object') notify(`Mejor coincidencia: ${pick.score}%${pick.mirror ? ' (volteada)' : ''}.`);
    } catch {
      notify('No se pudo cargar el detector facial.');
    } finally {
      setBusy(null);
    }
  };

  const onAutoAlign = async () => {
    setBusy('align');
    if (modelActive && bg) {
      try {
        const t = docRef.current.transform;
        const l = layerRef.current;
        const kp = await detectFaceNear(bg.image, [t.x, t.y], l ? Math.max(l.width, l.height) * t.scale : 200);
        if (kp) {
          setSceneFace(kp);
          notify('Cara de la escena detectada de nuevo.');
        } else notify('No encontré una cara ahí.');
      } catch {
        notify('No se pudo cargar el detector facial.');
      } finally {
        setBusy(null);
      }
      return;
    }
    try {
      const ok = await composeBest({ near: true, matchColor: false, onlyActive: true });
      if (ok) notify('Alineado con la cara más cercana.');
    } catch {
      notify('No se pudo cargar el detector facial. Alinea a mano.');
    } finally {
      setBusy(null);
    }
  };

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

  // Malla de adaptación a la forma de la cara de la escena
  const activeKp = active?.keypoints ?? null;
  const w = doc.warp;
  const mesh = useMemo(
    () =>
      layer && w.enabled && activeKp && sceneFace && layer.sourceId === activeId
        ? computeWarpMesh(layer, activeKp, sceneFace, w, doc.transform.flipX)
        : null,
    [layer, activeKp, sceneFace, w, doc.transform.flipX, activeId],
  );
  meshRef.current = mesh;

  useEffect(() => {
    if (!layer) return;
    const id = requestAnimationFrame(() => {
      const d = docRef.current;
      const grainCell = Math.max(1, d.adjustments.grainSize / d.transform.scale);
      renderFace(layer, d.adjustments, transfer, grainCell, processedRef.current);
      if (eraserRef.current) applyEraser(processedRef.current, eraserRef.current, finalRef.current);
      if (meshRef.current) renderWarp(finalRef.current, meshRef.current, warpedRef.current);
      setBaseTick((t) => t + 1);
    });
    return () => cancelAnimationFrame(id);
  }, [layer, transfer, pixelKey, mesh]);

  // ----------------------------------------------------------- historial
  const snapshotEraser = (): ImageData | null => {
    const er = eraserRef.current;
    return er ? get2d(er, true).getImageData(0, 0, er.width, er.height) : null;
  };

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
    if (meshRef.current) renderWarp(finalRef.current, meshRef.current, warpedRef.current);
    setBaseTick((t) => t + 1);
  };

  // ------------------------------------------- integración suave con la escena
  const baseCanvas = layer ? (mesh ? warpedRef.current : finalRef.current) : null;
  const { harmonize, soften, shade, softenAuto } = doc.adjustments;
  const blending = harmonize > 0 || soften > 0 || shade > 0;
  const needsField = harmonize > 0 || shade > 0;
  // El campo de corrección depende de dónde está colocado el rostro: se
  // recalcula al soltar (no en cada fotograma del arrastre).
  useEffect(() => {
    if (!baseCanvas || !bg || !needsField) {
      fieldRef.current = null;
      return;
    }
    const id = window.setTimeout(() => {
      fieldRef.current = computeBlendField(baseCanvas, bg.image, docRef.current.transform, sceneOcclusion, { shade: shade / 100 });
      setFieldTick((t) => t + 1);
    }, 90);
    return () => clearTimeout(id);
  }, [baseCanvas, bg, baseTick, doc.transform, sceneOcclusion, needsField, shade]);

  // Nitidez automática: cuánto suavizar tu rostro para que su textura sea la de la escena
  useEffect(() => {
    if (!baseCanvas || !bg || !softenAuto) return;
    const id = window.setTimeout(() => {
      const est = estimateSceneBlur(baseCanvas, bg.image, docRef.current.transform, sceneOcclusion);
      if (est === null) return;
      // un poco por debajo de lo medido: mejor algo nítido que emborronar ojos y boca
      const v = Math.round((Math.min(1.5, est * 0.6) / 1.5) * 100);
      setDoc((d) => (d.adjustments.softenAuto && Math.abs(d.adjustments.soften - v) > 2 ? { ...d, adjustments: { ...d.adjustments, soften: v } } : d));
    }, 250);
    return () => clearTimeout(id);
  }, [baseCanvas, bg, baseTick, doc.transform.scale, doc.transform.x, doc.transform.y, sceneOcclusion, softenAuto]);

  const softenKey = soften > 0 ? (soften / doc.transform.scale).toFixed(2) : '0';
  useEffect(() => {
    if (!baseCanvas) return;
    if (blending) {
      const s = docRef.current.adjustments;
      // hasta ~1.5 px de la escena, convertido a px del rostro
      const blurPx = ((s.soften / 100) * 1.5) / docRef.current.transform.scale;
      applyBlend(baseCanvas, fieldRef.current, s.harmonize / 100, blurPx, blendedRef.current, blendScratchRef.current);
    }
    setRenderTick((t) => t + 1);
  }, [baseCanvas, baseTick, fieldTick, harmonize, softenKey, blending]);

  /** Lienzo del rostro listo para componer (deformado e integrado con la escena). */
  const faceCanvas = baseCanvas ? (blending ? blendedRef.current : baseCanvas) : null;

  const onDetectScene = async () => {
    if (!bg) return;
    setDetectingScene(true);
    try {
      const l = layerRef.current;
      const t = docRef.current.transform;
      const kp =
        l && !needsPlacementRef.current
          ? await detectFaceNear(bg.image, [t.x, t.y], Math.max(l.width, l.height) * t.scale)
          : await detectSceneFace(bg.image);
      if (kp) {
        setSceneFace(kp);
        notify('Cara de la escena detectada: tu rostro se adapta a su forma.');
      } else notify('No encontré una cara en la escena.');
    } catch {
      notify('No se pudo cargar el detector facial.');
    } finally {
      setDetectingScene(false);
    }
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
      notify('Ahora toca la misma zona de piel en tu rostro.');
    } else {
      setTool('move');
      notify('Tono de piel igualado.');
    }
  };

  const onPickFace = (crop: Vec2) => {
    if (!layer) return;
    const [x, y] = crop;
    if (x < 0 || y < 0 || x >= layer.width || y >= layer.height || layer.mask[Math.floor(y) * layer.width + Math.floor(x)] < 0.1) {
      notify('Toca dentro de tu rostro.');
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
      facePoint: cropToSource(layer, crop),
      ...(wasGlobal ? { target: null, bgPoint: null } : {}),
    });
    if (!m.target || wasGlobal) {
      setTool('pickBg');
      notify('Ahora toca la misma zona de piel en la escena.');
    } else {
      setTool('move');
      notify('Tono de piel igualado.');
    }
  };

  const onGlobalMatch = () => {
    if (!layer || !bgCtxRef.current) return;
    const target = footprintStats(bgCtxRef.current, layer, doc.transform);
    if (!layer.stats || !target) {
      notify('Coloca tu rostro sobre la cara de la escena para igualar el tono.');
      return;
    }
    setMatch({ ...doc.match, mode: 'global', enabled: true, source: layer.stats, target, bgPoint: null, facePoint: null });
    notify('Tono igualado con la piel que hay bajo tu rostro.');
  };

  // ------------------------------------------------------- máscara
  const setMask = (fn: (m: MaskSettings) => MaskSettings) => {
    if (!activeId) return;
    setSources((list) => list.map((s) => (s.id === activeId ? { ...s, mask: fn(s.mask) } : s)));
  };
  const setMaskShape = (shape: MaskShape) => setMask((m) => ({ ...m, shape }));

  const onMaskKind = (kind: 'ellipse' | 'polygon') => {
    const mask = active?.mask;
    if (!mask || mask.shape.kind === kind) return;
    if (kind === 'polygon' && mask.shape.kind === 'ellipse') setMaskShape({ kind: 'polygon', points: ellipseToPolygon(mask.shape) });
    if (kind === 'ellipse') {
      const b = shapeBounds(mask.shape);
      setMaskShape({ kind: 'ellipse', cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, rx: (b.x1 - b.x0) / 2, ry: (b.y1 - b.y0) / 2, rotation: 0 });
    }
  };

  const onAutoMargin = (v: number) => {
    setAutoMargin(v);
    if (active?.keypoints) setMaskShape({ kind: 'polygon', points: scalePolygon(active.keypoints.oval, 1 + v / 100) });
  };

  const detectStatus: DetectStatus = !active
    ? { state: 'idle' }
    : active.detect === 'loading'
      ? { state: 'loading' }
      : active.detect === 'done'
        ? { state: 'done', message: 'Contorno de la cara detectado automáticamente.' }
        : active.detect === 'error'
          ? { state: 'error', message: 'No se detectó la cara. Ajusta el óvalo o dibuja el contorno con el lazo.' }
          : { state: 'idle' };

  // ----------------------------------------------------------- export
  const onExport = async (format: ExportFormat, quality: number, share: boolean) => {
    if (!bg) return;
    setExporting(true);
    try {
      const type = format === 'png' ? 'image/png' : 'image/jpeg';
      const blob = await exportComposite(bg.image, faceCanvas, doc.transform, doc.adjustments, type, quality, hairOverlay);
      const name = `${bg.name.replace(/\.[^.]+$/, '')}-faceblend.${format}`;
      if (share) {
        try {
          await navigator.share({ files: [new File([blob], name, { type })], title: 'FaceBlend' });
        } catch (e) {
          if ((e as Error).name !== 'AbortError') downloadBlob(blob, name);
        }
      } else {
        downloadBlob(blob, name);
        notify('Imagen guardada.');
      }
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
    switch (e.key.toLowerCase()) {
      case 'v':
        setTool('move');
        break;
      case 'm':
        if (active) setTool('mask');
        break;
      case 'e':
      case 'b':
        if (layer) setTool('eraser');
        break;
      case 'i':
        if (bg) setTool('pickBg');
        break;
      case 'o':
        if (layer) setTool('pickFace');
        break;
      case 'h':
        if (layer) setTransform({ ...t, flipX: !t.flipX });
        break;
      case '[':
        setBrush((b) => ({ ...b, size: Math.max(2, Math.round(b.size / 1.15)) }));
        break;
      case ']':
        setBrush((b) => ({ ...b, size: Math.min(400, Math.round(b.size * 1.15) + 1) }));
        break;
      case 'escape':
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
  const editingMask = tool === 'mask' && !!active;
  const srcMax = active ? Math.min(active.image.naturalWidth, active.image.naturalHeight) : 100;
  const facePointCrop: Vec2 | null =
    doc.match.facePoint && layer
      ? [(doc.match.facePoint[0] - layer.offsetX) * layer.k, (doc.match.facePoint[1] - layer.offsetY) * layer.k]
      : null;

  const hint: Record<Tool, string> = {
    move: 'Arrastra para mover · esquinas = tamaño · círculo = giro · Ctrl+rueda = zoom · Espacio+arrastrar = desplazar',
    mask: 'Define qué parte de tu foto se recorta · V para volver a la escena',
    eraser: 'Pinta sobre los bordes sobrantes · Alt = restaurar · [ ] = tamaño',
    pickBg: 'Haz clic en una zona de piel bien iluminada de la escena',
    pickFace: 'Haz clic en la misma zona de piel de tu rostro',
  };

  const panel = (() => {
    switch (tab) {
      case 'photos':
        return (
          <PhotosPanel
            bgUrl={bg?.url ?? null}
            bgName={bg?.name ?? null}
            onBgFile={onBgFile}
            sources={sources}
            activeId={activeId}
            onSelect={(id) => {
              if (id !== activeId) setActiveId(id);
            }}
            onRemove={onRemoveSource}
            onAddFiles={onAddFiles}
            onBest={onBest}
            bestBusy={busy === 'best' || busy === 'compose'}
            transform={doc.transform}
            transformDisabled={!hasFace || !bg}
            onTransform={setTransform}
            onCenter={() => bg && setTransform({ ...doc.transform, x: bg.image.naturalWidth / 2, y: bg.image.naturalHeight / 2 })}
            onAutoAlign={onAutoAlign}
            aligning={busy === 'align'}
            modelMode={useModel && modelState !== 'error'}
            model={
              <ModelCard
                model={faceModel}
                state={modelState}
                progress={modelProgress}
                photos={sources.length}
                enabled={useModel}
                onEnabled={(v) => {
                  setUseModel(v);
                  if (!v) {
                    autoComposeRef.current = true;
                    needsPlacementRef.current = true;
                  }
                }}
                applied={modelActive}
                fidelity={modelFidelity}
                onFidelity={setModelFidelity}
              />
            }
            shape={modelActive ? undefined : (
              <ShapePanel
                warp={doc.warp}
                onChange={(wp) => setDoc((d) => ({ ...d, warp: wp }))}
                hasScene={!!sceneFace}
                hasSource={!!activeKp}
                onDetectScene={onDetectScene}
                detecting={detectingScene}
                showOutline={showOutline}
                onShowOutline={setShowOutline}
                disabled={!hasFace || !bg}
              />)
            }
          />
        );
      case 'mask':
        return (
          <MaskPanel
            mask={active?.mask ?? null}
            onFeather={(v) => setMask((m) => ({ ...m, feather: v }))}
            onKind={onMaskKind}
            onEllipse={(patch) => active?.mask.shape.kind === 'ellipse' && setMaskShape({ ...active.mask.shape, ...patch })}
            onDetect={() => active && detectSource(active.id, autoMargin)}
            detect={detectStatus}
            autoMargin={autoMargin}
            onAutoMargin={onAutoMargin}
            hasAuto={!!active?.keypoints}
            maxFeather={Math.max(10, Math.round(srcMax * 0.08))}
            precision={precision}
            onPrecision={setPrecision}
            segState={active?.segState ?? 'idle'}
            sceneSegReady={!!sceneSeg}
            hasScene={!!sceneFace}
          />
        );
      case 'skin':
        return (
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
        );
      case 'adjust':
        return <AdjustmentsPanel value={doc.adjustments} disabled={!hasFace} onChange={(adj) => setDoc((d) => ({ ...d, adjustments: adj }))} />;
      case 'brush':
        return <BrushPanel brush={brush} onChange={setBrush} onClear={clearEraser} disabled={!hasFace} restore={restoreMode} onRestore={setRestoreMode} />;
    }
  })();

  const tabDisabled = { mask: !active, brush: !hasFace || !bg, skin: !hasFace || !bg, adjust: !hasFace };
  const showEmpty = !bg || !sources.length;

  return (
    <div className="flex h-dvh flex-col bg-zinc-950 text-zinc-200">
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
        bgInfo={bg ? `${bg.image.naturalWidth} × ${bg.image.naturalHeight}` : null}
      />
      <div className="flex min-h-0 flex-1">
        {!showEmpty && (
          <Toolbar
            tool={tool}
            onTool={setTool}
            onFlip={() => setTransform({ ...doc.transform, flipX: !doc.transform.flipX })}
            hasFace={hasFace}
          />
        )}
        <main className="relative min-w-0 flex-1">
          {showEmpty ? (
            <EmptyState bg={bg} sources={sources} onBgFile={onBgFile} onAddFiles={onAddFiles} modelState={useModel ? modelState : null} modelProgress={modelProgress} model={faceModel} />
          ) : editingMask ? (
            <SourceMaskEditor src={active!.image} srcKey={active!.id} shape={active!.mask.shape} feather={active!.mask.feather} onChange={setMaskShape} />
          ) : (
            <CanvasEditor
              bg={bg!.image}
              bgKey={bg!.url}
              face={faceCanvas}
              layerSize={layer ? { w: layer.width, h: layer.height } : null}
              warp={mesh}
              sceneOutline={showOutline && sceneFace ? sceneFace.oval : null}
              overlay={hairOverlay}
              renderTick={renderTick}
              transform={doc.transform}
              adjustments={doc.adjustments}
              showOriginal={showOriginal}
              tool={tool}
              brush={brush}
              restoreMode={restoreMode}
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
          )}
          {editingMask && (
            <div className="glass absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full py-1 pl-4 pr-1 text-xs text-zinc-300">
              Recortando tu foto
              <button className="btn-brand rounded-full px-3.5 py-1.5 font-medium text-white" onClick={() => setTool('move')}>
                Listo
              </button>
            </div>
          )}
          {(tool === 'pickBg' || tool === 'pickFace') && !editingMask && (
            <div className="glass pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 whitespace-nowrap rounded-full px-4 py-2 text-xs text-zinc-200">
              {tool === 'pickBg' ? 'Toca la piel de la escena' : 'Toca la piel de tu rostro'}
            </div>
          )}
          {busy === 'compose' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-zinc-950/40 backdrop-blur-[2px]">
              <div className="glass flex items-center gap-2.5 rounded-full px-5 py-2.5 text-sm text-zinc-100">
                <Loader2 size={16} className="animate-spin text-sky-400" />
                Colocando tu rostro…
              </div>
            </div>
          )}
          {toast && (
            <div className="glass pointer-events-none absolute bottom-20 left-1/2 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-center text-xs text-zinc-100 md:bottom-14">
              <Sparkles size={14} className="shrink-0 text-sky-300" />
              {toast}
            </div>
          )}
        </main>
        {!isMobile && !showEmpty && (
          <aside className="flex w-[340px] shrink-0 flex-col border-l border-white/[0.05] bg-zinc-900/70">
            <TabBar variant="top" tab={tab} onTab={selectTab} disabled={tabDisabled} />
            <div className="min-h-0 flex-1 overflow-y-auto">{panel}</div>
          </aside>
        )}
      </div>
      {isMobile && !showEmpty && (
        <div className="relative z-10 shrink-0">
          {sheetOpen && (
            <div className="relative -mt-4 max-h-[44dvh] overflow-y-auto overscroll-contain rounded-t-3xl bg-zinc-900 shadow-[0_-12px_40px_-12px_rgb(0_0_0/0.7)] ring-1 ring-white/[0.06]">
              <button
                className="sticky top-0 z-10 flex w-full justify-center bg-zinc-900/95 pb-1 pt-2.5 backdrop-blur"
                onClick={() => setSheetOpen(false)}
                aria-label="Ocultar panel"
              >
                <span className="h-1 w-10 rounded-full bg-white/20" />
              </button>
              <div className="-mt-1 pb-2">{panel}</div>
            </div>
          )}
          <TabBar variant="bottom" tab={tab} open={sheetOpen} onTab={selectTab} disabled={tabDisabled} />
        </div>
      )}
      {!isMobile && !showEmpty && (
        <footer className="flex h-8 shrink-0 items-center justify-between border-t border-white/[0.05] bg-zinc-950 px-4 text-[11px] text-zinc-500">
          <span className="truncate">{hint[tool]}</span>
          <span className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
            Tus fotos nunca salen del navegador
          </span>
        </footer>
      )}
    </div>
  );
}

function autoFeather(oval: [number, number][]): number {
  const xs = oval.map((p) => p[0]);
  return Math.max(4, Math.round((Math.max(...xs) - Math.min(...xs)) * 0.07));
}

function EmptyState({
  bg,
  sources,
  onBgFile,
  onAddFiles,
  modelState,
  modelProgress,
  model,
}: {
  bg: LoadedImage | null;
  sources: SourcePhoto[];
  onBgFile: (f: File) => void;
  onAddFiles: (f: File[]) => void;
  modelState: ModelState | null;
  modelProgress: [number, number] | null;
  model: FaceModel | null;
}) {
  const photosText = !sources.length
    ? 'Sube varias (de frente, ¾ izquierda y ¾ derecha): crearé un modelo 3D de tu cara'
    : modelState === 'building'
      ? `Escaneando… ${modelProgress ? `${modelProgress[0]}/${modelProgress[1]}` : ''}`
      : modelState === 'ready' && model
        ? `Modelo listo · ${model.used} foto${model.used > 1 ? 's' : ''} · toca para añadir más`
        : modelState === 'error'
          ? 'No se detectó tu cara: prueba con fotos más claras'
          : `${sources.length} foto${sources.length > 1 ? 's' : ''} · toca para añadir más`;
  const card =
    'group flex cursor-pointer items-center gap-4 rounded-2xl bg-white/[0.035] p-4 text-left ring-1 ring-inset ring-white/[0.07] transition-all hover:-translate-y-0.5 hover:bg-white/[0.06] hover:ring-sky-400/40 hover:shadow-[0_12px_30px_-12px_rgb(132_117_247/0.45)]';
  return (
    <div className="hero-glow flex h-full items-center justify-center overflow-y-auto p-5">
      <div className="w-full max-w-md space-y-8">
        <div className="space-y-3 text-center">
          <img src="/favicon.svg" alt="" className="mx-auto h-16 w-16 rounded-[20px] shadow-[0_12px_40px_-8px_rgb(132_117_247/0.6)] ring-1 ring-white/10" />
          <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-white sm:text-3xl">
            Pon tu cara en <span className="text-brand">cualquier foto</span>
          </h1>
          <p className="mx-auto max-w-sm text-sm leading-relaxed text-zinc-400">
            Primero escaneamos tus fotos y creamos un modelo de tu cara. Después lo adaptamos a la pose, la forma, la expresión y la luz de la escena.
          </p>
        </div>
        <div className="space-y-3">
          <ImagePicker multiple onFiles={onAddFiles} className={card}>
            <Step n={1} done={modelState ? modelState === 'ready' : sources.length > 0} busy={modelState === 'building'} thumb={sources[0]?.url} icon={<Images size={20} />} />
            <div className="min-w-0">
              <div className="font-medium text-zinc-100">Tus fotos</div>
              <div className="text-sm text-zinc-500">{photosText}</div>
            </div>
          </ImagePicker>
          <ImagePicker onFiles={(f) => onBgFile(f[0])} className={card}>
            <Step n={2} done={!!bg} thumb={bg?.url} icon={<ImagePlus size={20} />} />
            <div className="min-w-0">
              <div className="font-medium text-zinc-100">La escena</div>
              <div className="truncate text-sm text-zinc-500">{bg ? bg.name : 'La foto donde quieres aparecer: tu modelo se adaptará a esa cara'}</div>
            </div>
          </ImagePicker>
        </div>
        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-zinc-500">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
          Todo se procesa en tu dispositivo. Nada se sube a internet.
        </p>
      </div>
    </div>
  );
}

function Step({ n, done, busy, thumb, icon }: { n: number; done: boolean; busy?: boolean; thumb?: string; icon: React.ReactNode }) {
  return (
    <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-sky-500/20 to-glow/10 text-sky-300 ring-1 ring-inset ring-white/[0.08] transition-colors group-hover:text-white">
      {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : icon}
      {busy && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/45">
          <Loader2 size={18} className="animate-spin text-white" />
        </span>
      )}
      <span className={`absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${done ? 'bg-emerald-500 text-white' : 'bg-zinc-950/80 text-zinc-300'}`}>
        {done ? '✓' : n}
      </span>
    </div>
  );
}
