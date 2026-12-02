import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Sign up · deChat" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Signup({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const q = await searchParams;
  return <AuthForm mode="signup" error={one(q.error)} add={one(q.add)} />;
}

export default function SignupPage({ searchParams }: PageProps<"/signup">) {
  return (
    <Suspense fallback={<main className="h-dvh bg-black" />}>
      <Signup searchParams={searchParams} />
    </Suspense>
  );
}
