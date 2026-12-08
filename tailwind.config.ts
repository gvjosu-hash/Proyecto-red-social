import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        pulso: {
          50: "#fff1f0",
          100: "#ffdfdc",
          200: "#ffc4be",
          300: "#ff9b91",
          400: "#ff6252",
          500: "#ff3b2a",
          600: "#ed2312",
          700: "#c8190b",
          800: "#a5190e",
          900: "#881b12",
        },
        ink: "#14151a",
      },
      keyframes: {
        pulse_ring: {
          "0%": { transform: "scale(0.8)", opacity: "0.7" },
          "100%": { transform: "scale(2.2)", opacity: "0" },
        },
      },
      animation: { pulse_ring: "pulse_ring 1.8s ease-out infinite" },
    },
  },
  plugins: [],
} satisfies Config;
