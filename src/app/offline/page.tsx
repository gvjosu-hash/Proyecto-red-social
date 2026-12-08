export const metadata = { title: "Sin conexión" };

export default function Offline() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center p-8 text-center">
      <div className="text-5xl">📡</div>
      <h1 className="mt-4 text-xl font-bold">Sin conexión</h1>
      <p className="mt-2 max-w-xs text-sm text-gray-500">
        Pulso necesita internet para mostrarte lo que pasa cerca. Vuelve a intentarlo cuando recuperes señal.
      </p>
    </main>
  );
}
