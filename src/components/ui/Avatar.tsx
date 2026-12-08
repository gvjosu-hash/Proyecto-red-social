import { initials } from "@/lib/format";
import clsx from "clsx";

export function Avatar({ name, url, size = 40, className }: { name: string; url?: string | null; size?: number; className?: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={name}
      width={size}
      height={size}
      className={clsx("rounded-full object-cover bg-gray-100", className)}
      style={{ width: size, height: size }}
    />
  ) : (
    <div
      className={clsx("flex items-center justify-center rounded-full bg-gradient-to-br from-pulso-400 to-pulso-700 font-semibold text-white", className)}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {initials(name)}
    </div>
  );
}
