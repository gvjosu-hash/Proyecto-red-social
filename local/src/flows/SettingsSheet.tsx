// Ajustes: calidad, detalles de la escena que se conservan, animaciones y dispositivo.
import { Cpu, Settings as Gear, Trash2 } from "lucide-react";
import { gpuPreference } from "../lib/engine";
import { canEncodeWebp } from "../lib/settings";
import { Choice, Phase, SecondaryButton, Sheet, Toggle } from "../components/ui";
import type { Ctx } from "./ctx";

export function SettingsSheet({ ctx, closing, onClose }: { ctx: Ctx; closing: boolean; onClose: () => void }) {
  const s = ctx.settings, set = ctx.setSettings, m = ctx.models;
  return (
    <Sheet title="Ajustes" icon={<Gear className="size-5" />} closing={closing} onClose={onClose}>
      <Phase id="settings">
        <Section title="Calidad">
          <div className="grid grid-cols-2 gap-2">
            <Choice on={s.boost === 1} onClick={() => set({ boost: 1 })} title="Rápida" desc="128 px · segundos" />
            <Choice on={s.boost === 2} onClick={() => set({ boost: 2 })} title="Alta" desc="256 px · ~3× más lento" />
          </div>
        </Section>

        <Section title="Forma de la cara">
          <div className="grid grid-cols-3 gap-2">
            <Choice on={s.shape === 0} onClick={() => set({ shape: 0 })} title="De la escena" desc="Solo tus rasgos" />
            <Choice on={s.shape === 0.6} onClick={() => set({ shape: 0.6 })} title="Equilibrada" desc="Mitad y mitad" />
            <Choice on={s.shape === 0.9} onClick={() => set({ shape: 0.9 })} title="La tuya" desc="Contorno y proporciones" />
          </div>
          <p className="mt-2 text-xs text-ink-500">Ajusta el contorno, el largo de la cara y la posición de nariz y boca a los de tu modelo. En caras muy de perfil se aplica menos.</p>
        </Section>

        <Section title="De la escena">
          <div className="divide-y divide-ink-800">
            <Toggle on={s.color} onChange={(v) => set({ color: v })} title="Igualar el tono de piel" desc="Tu cara toma la luz y el color de la escena." />
            <Toggle on={s.occlusion} onChange={(v) => set({ occlusion: v })} title="Respetar lo que tapa la cara" desc="Botellas, vasos, manos, micrófonos… quedan delante de tu cara." />
            <Toggle on={s.glasses} onChange={(v) => set({ glasses: v })} title="Conservar los lentes" desc="Si la persona lleva gafas o lentes de sol, se mantienen." />
            <Toggle on={s.sweat} onChange={(v) => set({ sweat: v })} title="Conservar sudor, gotas y brillos" desc="Pasan enteros a tu cara. Algo más lento." />
          </div>
        </Section>

        <Section title="GIF y WebP animados">
          <div className="mb-2 grid grid-cols-3 gap-2">
            <Choice on={s.fluency === "auto"} onClick={() => set({ fluency: "auto" })} title="Automática" desc="Según la duración" />
            <Choice on={s.fluency === "full"} onClick={() => set({ fluency: "full" })} title="Completa" desc="Todos los fotogramas" />
            <Choice on={s.fluency === "light"} onClick={() => set({ fluency: "light" })} title="Ligera" desc="2× más rápido" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Choice
              on={s.animFormat === "same"}
              onClick={() => set({ animFormat: "same" })}
              title="Como el original"
              desc={canEncodeWebp ? "WebP si era WebP" : "WebP no disponible aquí"}
            />
            <Choice on={s.animFormat === "gif"} onClick={() => set({ animFormat: "gif" })} title="Siempre GIF" desc="Funciona en todas partes" />
          </div>
        </Section>

        <Section title="Dispositivo">
          {"gpu" in navigator && (
            <Toggle
              on={gpuPreference.enabled()}
              onChange={(v) => {
                gpuPreference.set(v);
                location.reload();
              }}
              title="Acelerar con la GPU"
              desc="Mucho más rápido si tu teléfono la soporta bien. Si da resultados raros, desactívalo."
            />
          )}
          {m?.cached && (
            <p className="flex items-center gap-2 py-2 text-xs text-ink-500">
              <Cpu className="size-4" /> Procesando con {m.gpu ? "la GPU" : `la CPU · ${m.threads} hilo${m.threads > 1 ? "s" : ""}`}
            </p>
          )}
          {ctx.modelReady && (
            <SecondaryButton onClick={() => confirm("¿Borrar tu modelo facial de este teléfono?") && ctx.deleteModel()}>
              <Trash2 className="size-4" /> Borrar mi modelo facial
            </SecondaryButton>
          )}
        </Section>
      </Phase>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wider text-ink-500 uppercase">{title}</h3>
      {children}
    </section>
  );
}
