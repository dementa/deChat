import { Suspense } from "react";
import { RacePage } from "@/components/race-page";

async function RaceRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RacePage key={id} id={id} />;
}

export default function RaceScreen({ params }: PageProps<"/c/[id]/race">) {
  return (
    <Suspense fallback={<div className="gradient-chat m-0 flex-1 rounded-b-[30px] opacity-60 lg:m-3 lg:rounded-[28px]" />}>
      <RaceRoute params={params} />
    </Suspense>
  );
}
