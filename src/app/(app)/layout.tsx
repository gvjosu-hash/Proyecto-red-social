import { AppProvider } from "@/components/AppProvider";
import { BottomNav } from "@/components/BottomNav";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <div className="mx-auto min-h-dvh max-w-xl pb-24">{children}</div>
      <BottomNav />
    </AppProvider>
  );
}
