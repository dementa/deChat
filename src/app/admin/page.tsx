import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { isDechatAdmin } from "@/server/stories";
import { AdminDashboard } from "@/components/admin/dashboard";
import "./admin.css";

export const metadata: Metadata = { title: "Admin · deChat", robots: { index: false, follow: false } };

/** The admin dashboard. Everyone else gets a 404 (it doesn't advertise that it exists). */
export default function AdminPage() {
  return (
    <Suspense fallback={<main className="min-h-dvh bg-[#0b0b0c]" />}>
      <Gate />
    </Suspense>
  );
}

async function Gate() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!isDechatAdmin(user)) notFound();
  return <AdminDashboard />;
}
