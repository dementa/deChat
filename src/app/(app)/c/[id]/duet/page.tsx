import { Suspense } from "react";
import { DuetPage } from "@/components/duet-page";

async function DuetRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DuetPage key={id} id={id} />;
}

export default function DuetScreen({ params }: PageProps<"/c/[id]/duet">) {
  return (
    <Suspense fallback={<div className="gradient-chat m-0 flex-1 rounded-b-[30px] opacity-60 lg:m-3 lg:rounded-[28px]" />}>
      <DuetRoute params={params} />
    </Suspense>
  );
}
