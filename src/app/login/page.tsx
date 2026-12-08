import { Suspense } from "react";
import { LoginForm } from "./LoginForm";

export const metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-10">
      <div className="mb-8 text-center">
        <div className="relative mx-auto mb-4 flex h-16 w-16 items-center justify-center">
          <span className="absolute inset-0 animate-pulse_ring rounded-full bg-pulso-400" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon.svg" alt="" className="relative h-16 w-16 rounded-2xl" />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Pulso</h1>
        <p className="mt-1 text-sm text-gray-500">Lo que pasa a tu alrededor, para actuar juntos.</p>
      </div>
      <Suspense>
        <LoginForm />
      </Suspense>
      <ul className="mt-10 grid grid-cols-3 gap-2 text-center text-xs text-gray-500">
        <li className="rounded-xl bg-white p-3 ring-1 ring-gray-200">📍<br />Por cercanía, no por algoritmo</li>
        <li className="rounded-xl bg-white p-3 ring-1 ring-gray-200">✅<br />Confirmo y Útil, no likes</li>
        <li className="rounded-xl bg-white p-3 ring-1 ring-gray-200">💬<br />Círculos que se disuelven</li>
      </ul>
    </main>
  );
}
