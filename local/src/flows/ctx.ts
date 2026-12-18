import type { ModelStatus } from "../lib/engine";
import type { Settings } from "../lib/settings";
import type { Source } from "../components/ui";

/** Estado compartido entre la pantalla de inicio y las ventanas flotantes. */
export interface Ctx {
  models: ModelStatus | null;
  refreshModels: () => Promise<void>;
  settings: Settings;
  setSettings: (p: Partial<Settings>) => void;
  sources: Source[];
  addSources: (files: FileList | null, group: Source["group"]) => Promise<void>;
  removeSource: (key: string) => void;
  /** el modelo facial ("self") está guardado */
  modelReady: boolean;
  saveModel: () => Promise<void>;
  deleteModel: () => Promise<void>;
  consent: boolean;
  setConsent: (v: boolean) => void;
}
