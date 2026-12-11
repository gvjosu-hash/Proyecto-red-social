export type Tool = 'move' | 'mask' | 'eraser' | 'pickBg' | 'pickFace';

export type BlendMode = 'source-over' | 'luminosity' | 'soft-light' | 'color' | 'multiply' | 'overlay';

export type Vec2 = [number, number];

/** Posición de la capa del rostro sobre el fondo (coordenadas en píxeles del fondo). */
export interface Transform {
  x: number;
  y: number;
  scale: number;
  /** grados */
  rotation: number;
  flipX: boolean;
}

export interface Adjustments {
  /** EV, -2..2 */
  exposure: number;
  /** -100..100 */
  brightness: number;
  contrast: number;
  temperature: number;
  tint: number;
  saturation: number;
  /** 0..100 */
  grain: number;
  /** tamaño del grano en píxeles del fondo, 1..4 */
  grainSize: number;
  /** 0..100 */
  opacity: number;
  blendMode: BlendMode;
  /** 0..100: fusión del borde con la luz y el color de la escena (tipo Poisson) */
  harmonize: number;
  /** 0..100: suavizar el detalle para igualar la nitidez de la escena */
  soften: number;
  /** estimar "soften" automáticamente comparando la textura con la escena */
  softenAuto: boolean;
  /** 0..100: tomar el patrón de luz y sombra de la cara de la escena */
  shade: number;
}

export interface LabStats {
  mean: [number, number, number];
  std: [number, number, number];
}

export interface ColorMatch {
  enabled: boolean;
  /** 0..100 */
  strength: number;
  /** 'patch' = muestras con cuentagotas; 'global' = Reinhard sobre toda la zona */
  mode: 'patch' | 'global';
  source: LabStats | null;
  target: LabStats | null;
  /** punto muestreado en el fondo (coordenadas del fondo) */
  bgPoint: Vec2 | null;
  /** punto muestreado en el rostro (coordenadas del recorte) */
  facePoint: Vec2 | null;
}

export type MaskShape =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotation: number }
  | { kind: 'polygon'; points: Vec2[] };

export interface MaskSettings {
  shape: MaskShape;
  /** difuminado en píxeles de la imagen origen */
  feather: number;
}

export interface BrushSettings {
  /** diámetro en píxeles de pantalla */
  size: number;
  /** 0..100 */
  hardness: number;
  /** 0..100 */
  flow: number;
}

/** Adaptación de la forma de tu cara a la de la escena (deformación por malla). */
export interface WarpSettings {
  enabled: boolean;
  /** 0..100: contorno (mandíbula, mejillas, frente) */
  contour: number;
  /** 0..100: rasgos (ojos, cejas, nariz, boca) */
  features: number;
}

/** Estado editable que entra en el historial de deshacer. */
export interface EditDoc {
  transform: Transform;
  adjustments: Adjustments;
  match: ColorMatch;
  warp: WarpSettings;
}

/** Puntos clave del rostro en coordenadas de la imagen donde se detectaron. */
export interface FaceKeypoints {
  /** ojo derecho del sujeto (a la izquierda en una foto frontal) */
  leftEye: Vec2;
  rightEye: Vec2;
  nose: Vec2;
  chin: Vec2;
  forehead: Vec2;
  oval: Vec2[];
  /** los 478 puntos de MediaPipe Face Mesh (para adaptar la forma) */
  points: Vec2[];
  /** profundidad de cada punto en px de la imagen (menor = más cerca de la cámara) */
  z: number[];
}

/** Pose e iluminación de una cara, para elegir la foto que mejor encaja. */
export interface FaceAnalysis {
  /** giro horizontal: <0 mira a un lado, >0 al otro (~ -0.6..0.6) */
  yaw: number;
  /** inclinación vertical (posición relativa de la nariz, ~0.3..0.7) */
  pitch: number;
  /** dirección de la luz: diferencia de luminancia entre mitades (-1..1) */
  light: number;
  /** luminancia media 0..1 */
  luma: number;
}

export type DetectState = 'idle' | 'loading' | 'done' | 'error';

/** Una de las fotos de rostro que ha subido el usuario. */
export interface SourcePhoto {
  id: string;
  image: HTMLImageElement;
  url: string;
  name: string;
  mask: MaskSettings;
  keypoints: FaceKeypoints | null;
  analysis: FaceAnalysis | null;
  detect: DetectState;
  /** coincidencia 0..100 con la cara del fondo (tras "elegir la mejor") */
  score: number | null;
  /** si encaja mejor volteada */
  mirror: boolean;
  /** segmentación pelo/fondo alrededor de la cara (para un recorte preciso) */
  seg: import('./utils/segmentation').SegMask | null;
  segState: DetectState;
}

/** Opciones de precisión del recorte. */
export interface PrecisionSettings {
  /** quitar tu pelo de la frente y las sienes */
  hair: boolean;
  /** quitar el fondo que se cuela por los bordes */
  background: boolean;
  /** mantener el pelo de la escena por delante de tu cara */
  sceneHair: boolean;
}

export type PanelTab = 'photos' | 'mask' | 'skin' | 'adjust' | 'brush';

export const DEFAULT_ADJUSTMENTS: Adjustments = {
  exposure: 0,
  brightness: 0,
  contrast: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  grain: 0,
  grainSize: 1,
  opacity: 100,
  blendMode: 'source-over',
  harmonize: 100,
  soften: 0,
  softenAuto: true,
  shade: 60,
};

export const DEFAULT_WARP: WarpSettings = { enabled: true, contour: 100, features: 35 };

export const DEFAULT_MATCH: ColorMatch = {
  enabled: true,
  strength: 100,
  mode: 'patch',
  source: null,
  target: null,
  bgPoint: null,
  facePoint: null,
};
