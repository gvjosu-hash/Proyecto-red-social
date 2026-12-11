import { useCallback, useRef, useState } from 'react';
import type { EditDoc } from '../types';

export interface HistoryEntry {
  doc: EditDoc;
  /** instantánea de la máscara del borrador (null = sin borrador aún) */
  eraser: ImageData | null;
}

const LIMIT = 40;

/**
 * Pila de deshacer/rehacer. Las entradas guardan el documento de edición
 * (transformación + ajustes + igualación) y una instantánea del borrador.
 */
export function useHistory() {
  const stack = useRef<HistoryEntry[]>([]);
  const index = useRef(-1);
  const [, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);

  const current = useCallback((): HistoryEntry | null => stack.current[index.current] ?? null, []);

  const push = useCallback((entry: HistoryEntry) => {
    stack.current = stack.current.slice(0, index.current + 1);
    stack.current.push(entry);
    if (stack.current.length > LIMIT) stack.current.shift();
    index.current = stack.current.length - 1;
    bump();
  }, []);

  const reset = useCallback((entry: HistoryEntry) => {
    stack.current = [entry];
    index.current = 0;
    bump();
  }, []);

  const undo = useCallback((): HistoryEntry | null => {
    if (index.current <= 0) return null;
    index.current--;
    bump();
    return stack.current[index.current];
  }, []);

  const redo = useCallback((): HistoryEntry | null => {
    if (index.current >= stack.current.length - 1) return null;
    index.current++;
    bump();
    return stack.current[index.current];
  }, []);

  return {
    push,
    reset,
    undo,
    redo,
    current,
    canUndo: index.current > 0,
    canRedo: index.current < stack.current.length - 1,
  };
}
