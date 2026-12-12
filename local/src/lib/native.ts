// Funciones de la app de Android (Capacitor). En el WebView no funcionan la
// descarga con <a download> ni navigator.share, así que se usan plugins nativos.
import { Capacitor } from "@capacitor/core";

export const isNative = Capacitor.isNativePlatform();

async function toBase64(blob: Blob): Promise<string> {
  const r = new FileReader();
  return new Promise((resolve, reject) => {
    r.onload = () => resolve(String(r.result).split(",", 2)[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Guarda en Documentos/Mueca. Devuelve la ruta visible para el usuario. */
export async function nativeSave(blob: Blob, name: string): Promise<string> {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  await Filesystem.writeFile({ path: `Mueca/${name}`, data: await toBase64(blob), directory: Directory.Documents, recursive: true });
  return `Documentos/Mueca/${name}`;
}

/** Abre el menú de compartir del teléfono (desde ahí también se puede guardar en la galería). */
export async function nativeShare(blob: Blob, name: string) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import("@capacitor/filesystem"), import("@capacitor/share")]);
  const { uri } = await Filesystem.writeFile({ path: name, data: await toBase64(blob), directory: Directory.Cache });
  await Share.share({ files: [uri], title: "Hecho con Mueca" });
}
