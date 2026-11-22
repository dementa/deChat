import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Terms of Service · deChat" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="November 16, 2026">
      <p>
        These terms are an agreement between you and Dementa Technologies (&quot;we&quot;) for using deChat at chat.dementa.space. By
        using deChat you agree to them. If you don&apos;t agree, please don&apos;t use deChat.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You must be at least 13 years old to use deChat.</li>
        <li>You sign in with your Google account. Keep it secure; you&apos;re responsible for what happens under your account.</li>
        <li>Use your real name or a name people know you by, and don&apos;t pretend to be someone else.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>Don&apos;t use deChat to:</p>
      <ul>
        <li>harass, threaten, bully or abuse anyone;</li>
        <li>share content that is illegal, sexually exploits anyone, or that you don&apos;t have the right to share;</li>
        <li>send spam, scams or malware;</li>
        <li>try to break into accounts, overload the service, or get around its limits or security.</li>
      </ul>

      <h2>Your content</h2>
      <p>
        You own what you send. You give us permission to store, process and deliver it to the people you send it to, only so that
        deChat works. You&apos;re responsible for what you send.
      </p>

      <h2>Our rights</h2>
      <p>
        We may remove content or suspend or close accounts that break these terms or put others at risk. We may change, pause or stop
        parts of deChat at any time.
      </p>

      <h2>No warranty</h2>
      <p>
        deChat is provided &quot;as is&quot;, without warranties of any kind. We work to keep it running and your data safe, but we
        can&apos;t promise it will always be available, error-free, or that messages will never be lost. Keep your own copies of anything
        important.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the extent the law allows, we aren&apos;t liable for indirect or consequential losses, or for loss of data, arising from your
        use of deChat.
      </p>

      <h2>Privacy</h2>
      <p>
        Our <Link href="/privacy">Privacy Policy</Link> explains what we collect and how we use it.
      </p>

      <h2>Ending</h2>
      <p>
        You can stop using deChat at any time and ask us to delete your account by messaging <strong>@dementa</strong> on deChat.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms. We&apos;ll change the date above, and tell you in the app if a change is significant. Continuing to
        use deChat after a change means you accept the new terms.
      </p>

      <h2>Contact</h2>
      <p>
        Questions? Message <strong>@dementa</strong> on deChat.
      </p>
    </LegalPage>
  );
}
