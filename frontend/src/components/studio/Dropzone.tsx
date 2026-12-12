"use client";

import { Loader2, UploadCloud } from "lucide-react";
import { useDropzone, type Accept } from "react-dropzone";
import { cn } from "@/lib/utils";

/** Zona de arrastrar y soltar (también abre el selector de archivos al tocarla). */
export function Dropzone({
  onFiles,
  accept,
  multiple = false,
  busy = false,
  title,
  hint,
  compact = false,
}: {
  onFiles: (files: File[]) => void;
  accept: Accept;
  multiple?: boolean;
  busy?: boolean;
  title: string;
  hint?: string;
  compact?: boolean;
}) {
  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: (files) => files.length && onFiles(files),
    accept,
    multiple,
    disabled: busy,
  });
  return (
    <div
      {...getRootProps()}
      className={cn(
        "group relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-white/[0.02] text-center transition-colors hover:border-violet-400/50 hover:bg-violet-500/[0.04]",
        compact ? "px-3 py-4" : "px-4 py-7",
        isDragActive && "border-violet-400 bg-violet-500/10",
        busy && "cursor-wait opacity-70",
      )}
    >
      <input {...getInputProps()} />
      {busy ? (
        <Loader2 className="size-5 animate-spin text-violet-300" />
      ) : (
        <UploadCloud className="size-5 text-muted-foreground transition-colors group-hover:text-violet-300" />
      )}
      <p className="text-sm font-medium text-foreground/90">{busy ? "Analizando…" : isDragActive ? "Suelta aquí" : title}</p>
      {hint && !busy && <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}
