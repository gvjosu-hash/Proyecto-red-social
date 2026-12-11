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

/** Estado editable que entra en el historial de deshacer. */
export interface EditDoc {
  transform: Transform;
  adjustments: Adjustments;
  match: ColorMatch;
}

/** Puntos clave del rostro en coordenadas de la imagen donde se detectaron. */
export interface FaceKeypoints {
  leftEye: Vec2;
  rightEye: Vec2;
  oval: Vec2[];
}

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
};

export const DEFAULT_MATCH: ColorMatch = {
  enabled: true,
  strength: 100,
  mode: 'patch',
  source: null,
  target: null,
  bgPoint: null,
  facePoint: null,
};
