import { redirect } from "next/navigation";
import { Suspense } from "react";

/** Sign-up is the same "Continue with Google" button now. */
async function ToLogin({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const add = (await searchParams).add;
  redirect(typeof add === "string" ? `/login?add=${encodeURIComponent(add)}` : "/login");
  return null;
}

export default function SignupPage({ searchParams }: PageProps<"/signup">) {
  return (
    <Suspense fallback={<main className="h-dvh bg-black" />}>
      <ToLogin searchParams={searchParams} />
    </Suspense>
  );
}
