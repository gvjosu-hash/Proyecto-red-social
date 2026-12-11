/**
 * Carga local de imágenes. Usamos URL.createObjectURL: la imagen tiene el mismo
 * origen que la página, así que el canvas no queda "contaminado" (tainted) y
 * getImageData / toBlob funcionan sin errores de CORS.
 */
export interface LoadedImage {
  image: HTMLImageElement;
  url: string;
  name: string;
}

export async function loadImageFile(file: File): Promise<LoadedImage> {
  if (!file.type.startsWith('image/')) throw new Error('El archivo no es una imagen');
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(`No se pudo decodificar "${file.name}"`);
  }
  return { image, url, name: file.name };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
