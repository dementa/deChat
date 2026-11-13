import { Suspense } from "react";
import { ChatView } from "@/components/chat-view";

async function ChatRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ChatView key={id} id={id} />;
}

export default function ChatPage({ params }: PageProps<"/c/[id]">) {
  return (
    <Suspense fallback={<div className="gradient-chat m-0 flex-1 rounded-b-[30px] opacity-60 lg:m-3 lg:mb-[86px] lg:rounded-[28px]" />}>
      <ChatRoute params={params} />
    </Suspense>
  );
}
