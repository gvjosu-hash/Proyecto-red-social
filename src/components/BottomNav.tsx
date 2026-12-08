"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Map, Plus, MessagesSquare, User } from "lucide-react";
import clsx from "clsx";

const items = [
  { href: "/feed", label: "Cerca", icon: Home },
  { href: "/mapa", label: "Mapa", icon: Map },
  { href: "/nueva", label: "Publicar", icon: Plus, primary: true },
  { href: "/circulos", label: "Círculos", icon: MessagesSquare },
  { href: "/perfil", label: "Perfil", icon: User },
];

export function BottomNav() {
  const path = usePathname();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-[1000] border-t border-gray-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="mx-auto flex max-w-xl items-end justify-around px-2">
        {items.map(({ href, label, icon: Icon, primary }) => {
          const active = path === href || path.startsWith(href + "/");
          return (
            <li key={href}>
              <Link
                href={href}
                className={clsx(
                  "flex flex-col items-center gap-0.5 px-3 py-2 text-[11px] font-medium",
                  active ? "text-pulso-600" : "text-gray-500",
                )}
              >
                {primary ? (
                  <span className="-mt-5 flex h-12 w-12 items-center justify-center rounded-full bg-pulso-500 text-white shadow-lg shadow-pulso-500/40">
                    <Icon size={24} />
                  </span>
                ) : (
                  <Icon size={22} strokeWidth={active ? 2.4 : 1.8} />
                )}
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
