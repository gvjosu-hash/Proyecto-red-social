import type { NextConfig } from "next";

/**
 * - Docker: "standalone" (node server.js, imagen mínima).
 * - Vercel / hosting estático: NEXT_OUTPUT=export genera HTML/JS estático en `out/`
 *   (la app es 100 % cliente: toda la lógica habla con el backend por REST).
 */
const nextConfig: NextConfig = {
  output: process.env.NEXT_OUTPUT === "export" ? "export" : "standalone",
  reactStrictMode: true,
};

export default nextConfig;
