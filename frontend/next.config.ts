import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // imagen mínima para Docker (node server.js)
  output: "standalone",
  reactStrictMode: true,
};

export default nextConfig;
