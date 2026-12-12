"use client";

import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, Trash2, UserRound, Users, X } from "lucide-react";
import { useState } from "react";
import { abs } from "@/lib/api";
import { useStudio } from "@/lib/store";
import type { SourceIdentity } from "@/lib/types";
import { cn, faceColor } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PanelSection } from "@/components/ui/panel";
import { Dropzone } from "./Dropzone";

/** Panel derecho (arriba): identidades fuente y pares cara del target → fuente. */
export function FaceMappingPanel() {
  const { target, sources, pairs, selectedFace, selectFace, assign, assignAll, addSource, removeSource, busy, health } = useStudio();
  const [name, setName] = useState("");
  const maxPhotos = health?.limits.max_source_photos ?? 10;

  return (
    <>
      <PanelSection title="Caras fuente" icon={<UserRound />} action={sources.length > 0 && <Badge>{sources.length}</Badge>}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nombre (opcional)"
          className="h-8 w-full rounded-lg bg-white/[0.04] px-2.5 text-xs ring-1 ring-inset ring-white/10 placeholder:text-muted-foreground focus:outline-none focus:ring-violet-400/50"
        />
        <Dropzone
          compact
          multiple
          onFiles={(files) => {
            addSource(files.slice(0, maxPhotos), name);
            setName("");
          }}
          accept={{ "image/*": [".jpg", ".jpeg", ".png", ".webp"] }}
          busy={busy.source}
          title="Fotos de una persona"
          hint={`1 a ${maxPhotos} fotos de la misma persona: se combinan en una identidad más estable`}
        />
        <AnimatePresence initial={false}>
          {sources.map((s) => (
            <motion.div
              key={s.id}
              layout
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="group flex items-center gap-2.5 overflow-hidden rounded-xl bg-white/[0.03] p-1.5 pr-2 ring-1 ring-inset ring-white/[0.06]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={abs(s.thumb_url)} alt={s.name} className="size-10 rounded-lg object-cover" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{s.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {s.faces_found}/{s.photos} foto{s.photos === 1 ? "" : "s"} con cara
                </p>
              </div>
              {target && target.faces.length > 1 && (
                <Button size="sm" variant="ghost" onClick={() => assignAll(s.id)} title="Asignar a todas las caras">
                  <Users />
                </Button>
              )}
              <Button size="icon" variant="ghost" onClick={() => removeSource(s.id)} title="Eliminar" className="opacity-60 hover:opacity-100">
                <Trash2 />
              </Button>
            </motion.div>
          ))}
        </AnimatePresence>
      </PanelSection>

      <PanelSection
        title="Face mapping"
        icon={<ArrowRight />}
        action={target && <Badge tone={Object.keys(pairs).length ? "accent" : "default"}>{Object.keys(pairs).length}/{target.faces.length}</Badge>}
      >
        {!target ? (
          <p className="text-xs text-muted-foreground">Sube un target para ver sus caras.</p>
        ) : target.faces.length === 0 ? (
          <p className="text-xs text-amber-300/90">No se detectaron caras en este target.</p>
        ) : (
          <div className="space-y-2">
            {target.faces.map((f) => (
              <div
                key={f.id}
                onClick={() => selectFace(f.id)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-xl p-1.5 ring-1 ring-inset transition",
                  selectedFace === f.id ? "bg-white/[0.06] ring-white/15" : "ring-transparent hover:bg-white/[0.03]",
                )}
              >
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={abs(f.thumb_url)} alt={`Cara ${f.id + 1}`} className="size-11 rounded-lg object-cover" style={{ boxShadow: `0 0 0 2px ${faceColor(f.id)}` }} />
                  <span className="absolute -top-1.5 -left-1.5 flex size-4 items-center justify-center rounded-full text-[9px] font-bold text-black" style={{ background: faceColor(f.id) }}>
                    {f.id + 1}
                  </span>
                </div>
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                <SourcePicker sources={sources} value={pairs[f.id] ?? null} onChange={(id) => assign(f.id, id)} />
              </div>
            ))}
            <p className="text-[11px] leading-snug text-muted-foreground">Las caras sin asignar se quedan como están.</p>
          </div>
        )}
      </PanelSection>
    </>
  );
}

function SourcePicker({ sources, value, onChange }: { sources: SourceIdentity[]; value: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const current = sources.find((s) => s.id === value);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-xs ring-1 ring-inset transition",
            current ? "bg-violet-500/10 ring-violet-400/30" : "border-dashed bg-white/[0.02] ring-white/10 hover:ring-white/20",
          )}
        >
          {current ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={abs(current.thumb_url)} alt="" className="size-7 rounded-md object-cover" />
              <span className="min-w-0 flex-1 truncate font-medium">{current.name}</span>
            </>
          ) : (
            <span className="flex-1 text-muted-foreground">{sources.length ? "Elegir cara fuente" : "Añade una cara fuente"}</span>
          )}
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          className="z-50 w-60 rounded-xl border border-white/10 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur-xl"
          onClick={(e) => e.stopPropagation()}
        >
          {sources.length === 0 && <p className="p-2 text-xs text-muted-foreground">Sube primero fotos de una persona.</p>}
          {sources.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                onChange(s.id);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-white/[0.06]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={abs(s.thumb_url)} alt="" className="size-7 rounded-md object-cover" />
              <span className="flex-1 truncate">{s.name}</span>
              {s.id === value && <Check className="size-3.5 text-violet-300" />}
            </button>
          ))}
          {value && (
            <button
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
              className="mt-1 flex w-full items-center gap-2 rounded-lg border-t border-white/[0.06] p-1.5 pt-2 text-left text-xs text-muted-foreground hover:bg-white/[0.06]"
            >
              <X className="size-3.5" /> No cambiar esta cara
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
