"use client";

import { usePathname } from "next/navigation";
import { CallLayer } from "./call";
import { DuetProvider } from "./duet";
import { NotificationPrompt } from "./notifications";
import { SecureGate } from "./secure-gate";
import { UpdateBar } from "./update-bar";
import { AiPanelHost } from "./ai-trainer";
import { Sidebar } from "./sidebar";

/**
 * Mobile: the chat list and a chat are separate full screens.
 * Desktop (lg+): list on the left, open chat on the right.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const inChat = usePathname().startsWith("/c/");
  return (
    <DuetProvider>
    <div className="flex h-dvh overflow-hidden bg-black text-white">
      <aside className={`${inChat ? "hidden" : "flex"} w-full shrink-0 flex-col lg:flex lg:w-[400px] xl:w-[420px]`}>
        <Sidebar />
      </aside>
      <section className={`${inChat ? "flex" : "hidden"} min-w-0 flex-1 flex-col lg:flex lg:pb-0`}>{children}</section>
      <NotificationPrompt />
    </div>
    <CallLayer />
    <SecureGate />
    <UpdateBar />
    <AiPanelHost />
    </DuetProvider>
  );
}

export function Splash() {
  return (
    <div className="flex h-dvh bg-black">
      <div className="w-full lg:w-[400px] xl:w-[420px]">
        <div className="gradient-home h-[330px] rounded-b-[30px] opacity-90 lg:mx-3 lg:mt-3 lg:rounded-[28px]" />
      </div>
      <div className="hidden flex-1 p-3 pb-[86px] lg:block">
        <div className="gradient-chat h-full rounded-[28px] opacity-60" />
      </div>
    </div>
  );
}
