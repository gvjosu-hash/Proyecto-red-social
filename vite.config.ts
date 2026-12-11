import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // MediaPipe se carga bajo demanda (import dinámico); no hace falta pre-empaquetarlo.
  optimizeDeps: { exclude: ['@mediapipe/tasks-vision'] },
});
