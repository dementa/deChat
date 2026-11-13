import { ChatBubbleIcon } from "@/components/icons";

/** Desktop right pane when no chat is open (hidden on mobile). */
export default function Home() {
  return (
    <div className="flex h-full flex-col p-3 pb-[86px]">
      <div className="gradient-chat flex flex-1 flex-col items-center justify-center rounded-[28px] p-8 text-center">
        <span className="grid h-16 w-16 place-items-center rounded-full bg-white/20 ring-1 ring-white/30 backdrop-blur">
          <ChatBubbleIcon className="h-7 w-7" />
        </span>
        <h2 className="mt-5 text-[28px] font-semibold leading-tight tracking-[-0.035em]">Pick up where you left off</h2>
        <p className="mt-2 max-w-xs text-sm text-white/75">Choose a chat on the left, or tap Add to start a new one.</p>
      </div>
    </div>
  );
}
