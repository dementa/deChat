import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Log in · deChat" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Login({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const q = await searchParams;
  return <AuthForm mode="login" error={one(q.error)} add={one(q.add)} />;
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<main className="h-dvh bg-black" />}>
      <Login searchParams={searchParams} />
    </Suspense>
  );
}
