"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
import { FaceMappingPanel } from "./FaceMappingPanel";
import { GeneratePanel } from "./GeneratePanel";
import { Header } from "./Header";
import { HistoryStrip } from "./HistoryStrip";
import { QualityPanel } from "./QualityPanel";
import { TargetPanel } from "./TargetPanel";
import { Viewport } from "./Viewport";

type MobileTab = "target" | "view" | "faces";

/** Layout tipo estudio: 3 columnas en escritorio, pestañas en móvil. */
export function Studio() {
  const { init, error, setError, backendDown } = useStudio();
  const [tab, setTab] = useState<MobileTab>("target");
  useEffect(() => {
    init();
  }, [init]);
  // sin backend, en el móvil se muestra directamente la ayuda de conexión
  useEffect(() => {
    if (backendDown) setTab("view");
  }, [backendDown]);

  return (
    <div className="flex h-dvh flex-col">
      <Header />
      <div className="grid min-h-0 flex-1 lg:grid-cols-[280px_minmax(0,1fr)_340px]">
        <aside className={cn("min-h-0 overflow-y-auto border-r border-white/[0.06] bg-panel", tab !== "target" && "hidden lg:block")}>
          <TargetPanel />
        </aside>
        <main className={cn("flex min-h-0 min-w-0 flex-col", tab !== "view" && "hidden lg:flex")}>
          <div className="min-h-0 flex-1">
            <Viewport />
          </div>
          <HistoryStrip />
        </main>
        <aside className={cn("flex min-h-0 flex-col border-l border-white/[0.06] bg-panel", tab !== "faces" && "hidden lg:flex")}>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <FaceMappingPanel />
            <QualityPanel />
          </div>
          <GeneratePanel />
        </aside>
      </div>
      <nav className="grid grid-cols-3 border-t border-white/[0.06] bg-panel lg:hidden">
        {(
          [
            ["target", "Target"],
            ["view", "Vista"],
            ["faces", "Caras y generar"],
          ] as [MobileTab, string][]
        ).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={cn("py-3 text-xs font-medium", tab === id ? "text-violet-300" : "text-muted-foreground")}>
            {label}
          </button>
        ))}
      </nav>

      <AnimatePresence>
        {error && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="fixed bottom-16 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-xl bg-zinc-900/95 px-3.5 py-2.5 text-sm shadow-2xl ring-1 ring-red-400/30 backdrop-blur lg:bottom-6"
            role="alert"
          >
            <AlertCircle className="size-4 shrink-0 text-red-400" />
            <span>{error}</span>
            <button onClick={() => setError(null)} className="ml-1 text-muted-foreground hover:text-foreground" aria-label="Cerrar">
              <X className="size-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
