import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell, Splash } from "@/components/app-shell";
import { ChatProvider } from "@/components/chat-store";
import { WelcomeSheet } from "@/components/welcome-sheet";
import { InstallPrompt } from "@/components/install-prompt";
import { getCurrentUser } from "@/server/auth";

async function Authed({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  // Cookie exists but session is invalid/expired: clear it, then go to login.
  if (!user) redirect("/api/auth/logout");
  return (
    <ChatProvider me={user}>
      <AppShell>{children}</AppShell>
      <WelcomeSheet />
      <InstallPrompt />
    </ChatProvider>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<Splash />}>
      <Authed>{children}</Authed>
    </Suspense>
  );
}
