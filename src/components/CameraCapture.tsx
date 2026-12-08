"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, SwitchCamera, Video, X, Circle as Dot, Square } from "lucide-react";
import clsx from "clsx";

export interface CapturedMedia {
  blob: Blob;
  kind: "image" | "video";
  live: boolean;
  previewUrl: string;
}

const MAX_VIDEO_SECONDS = 15;

function pickVideoMime() {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? null;
}

/**
 * Cámara en vivo con MediaDevices API. Las fotos/videos capturados aquí
 * se marcan como "en vivo" y reciben prioridad visual en el feed.
 */
export function CameraCapture({ onCapture, onClose }: { onCapture: (m: CapturedMedia) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [mode, setMode] = useState<"photo" | "video">("photo");
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      setError(null);
      stop();
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("Tu navegador no permite acceder a la cámara. Prueba desde el celular con HTTPS.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1280 } },
          audio: mode === "video",
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (e) {
        const name = (e as DOMException)?.name;
        setError(
          name === "NotAllowedError"
            ? "Permiso de cámara denegado. Habilítalo en la configuración del navegador."
            : "No pudimos abrir la cámara.",
        );
      }
    }
    start();
    return () => {
      cancelled = true;
      stop();
    };
  }, [facing, mode, stop]);

  useEffect(() => {
    if (!recording) return;
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  useEffect(() => {
    if (recording && elapsed >= MAX_VIDEO_SECONDS) recorderRef.current?.stop();
  }, [elapsed, recording]);

  function takePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d")!;
    if (facing === "user") {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stop();
        onCapture({ blob, kind: "image", live: true, previewUrl: URL.createObjectURL(blob) });
      },
      "image/jpeg",
      0.85,
    );
  }

  function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    const mime = pickVideoMime();
    if (!streamRef.current || !mime) {
      setError("Tu navegador no permite grabar video.");
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(streamRef.current, { mimeType: mime, videoBitsPerSecond: 2_000_000 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      setRecording(false);
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      stop();
      onCapture({ blob, kind: "video", live: true, previewUrl: URL.createObjectURL(blob) });
    };
    recorderRef.current = rec;
    setElapsed(0);
    rec.start(250);
    setRecording(true);
  }

  return (
    <div className="fixed inset-0 z-[2000] flex flex-col bg-black text-white">
      <div className="flex items-center justify-between p-4">
        <button onClick={() => (stop(), onClose())} aria-label="Cerrar" className="rounded-full bg-white/10 p-2">
          <X size={22} />
        </button>
        {recording ? (
          <span className="flex items-center gap-1.5 rounded-full bg-pulso-500 px-3 py-1 text-sm font-semibold tabular-nums">
            <Dot size={10} fill="currentColor" /> {elapsed}s / {MAX_VIDEO_SECONDS}s
          </span>
        ) : (
          <span className="text-sm font-semibold uppercase tracking-wider text-pulso-300">● Captura en vivo</span>
        )}
        <button
          onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          aria-label="Cambiar cámara"
          className="rounded-full bg-white/10 p-2"
          disabled={recording}
        >
          <SwitchCamera size={22} />
        </button>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          muted
          className={clsx("h-full w-full object-cover", facing === "user" && "-scale-x-100")}
        />
        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-white/80">{error}</div>
        )}
      </div>

      <div className="flex flex-col items-center gap-4 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-2 rounded-full bg-white/10 p-1 text-sm">
          {(["photo", "video"] as const).map((m) => (
            <button
              key={m}
              disabled={recording}
              onClick={() => setMode(m)}
              className={clsx("flex items-center gap-1.5 rounded-full px-4 py-1.5", mode === m && "bg-white text-black")}
            >
              {m === "photo" ? <Camera size={15} /> : <Video size={15} />}
              {m === "photo" ? "Foto" : "Video"}
            </button>
          ))}
        </div>
        <button
          onClick={mode === "photo" ? takePhoto : toggleRecording}
          aria-label={mode === "photo" ? "Tomar foto" : recording ? "Detener" : "Grabar"}
          className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white"
        >
          {mode === "photo" ? (
            <span className="h-16 w-16 rounded-full bg-white" />
          ) : recording ? (
            <Square size={28} fill="#ff3b2a" className="text-pulso-500" />
          ) : (
            <span className="h-16 w-16 rounded-full bg-pulso-500" />
          )}
        </button>
      </div>
    </div>
  );
}
