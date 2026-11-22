import Link from "next/link";

/** Shared frame for /privacy and /terms: public, readable without an account. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh overflow-y-auto bg-black text-white">
      <div className="mx-auto max-w-2xl px-5 pb-16 pt-[max(env(safe-area-inset-top),28px)]">
        <Link href="/" className="text-[13px] font-semibold tracking-wide text-white/70 hover:text-white">
          deChat
        </Link>
        <h1 className="mt-8 text-[32px] font-semibold leading-tight tracking-[-0.03em]">{title}</h1>
        <p className="mt-2 text-[13px] text-white/50">Last updated {updated}</p>
        <div className="legal mt-8 space-y-4 text-[15px] leading-relaxed text-white/80 [&_a]:text-[var(--accent)] [&_a]:underline [&_h2]:mt-10 [&_h2]:text-[19px] [&_h2]:font-semibold [&_h2]:text-white [&_li]:ml-5 [&_li]:list-disc [&_li]:pl-1 [&_strong]:text-white [&_ul]:space-y-2">
          {children}
        </div>
        <p className="mt-12 border-t border-white/10 pt-6 text-[13px] text-white/45">
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link>
        </p>
      </div>
    </main>
  );
}
