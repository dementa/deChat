import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy Policy · deChat" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="November 16, 2026">
      <p>
        deChat is a messaging app run by Dementa Technologies (&quot;we&quot;). This policy explains what we collect when you use deChat at
        chat.dementa.space, why, and the choices you have. We don&apos;t sell your data and we don&apos;t show ads.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>From Google sign-in:</strong> your Google account ID, name and email address. We ask Google only for basic profile
          and email (&quot;openid email profile&quot;). We never see your Google password and we don&apos;t access your Gmail, contacts,
          Drive or anything else in your Google account.
        </li>
        <li>
          <strong>Your profile:</strong> your display name, @username and profile photo, which other deChat users can see.
        </li>
        <li>
          <strong>Your phone number</strong>, if you choose to add and verify one. It is never shown to anyone; people who already
          have your number can use it to find you.
        </li>
        <li>
          <strong>What you send:</strong> messages, photos, videos, voice notes, files, stickers and GIFs, and who you send them to.
        </li>
        <li>
          <strong>Your circle:</strong> the people you add and the requests you send or receive.
        </li>
        <li>
          <strong>Technical data:</strong> a login cookie that keeps you signed in, push-notification subscriptions for your devices,
          and basic server logs (such as IP address and errors) that we use to keep the service running and secure.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To create your account, sign you in and keep your account secure.</li>
        <li>To deliver your messages, calls, duets and games to the people you choose.</li>
        <li>To let people find you by your exact @username, or by your phone number if they already have it.</li>
        <li>To send you notifications you&apos;ve allowed.</li>
        <li>To fix problems, prevent abuse and improve deChat.</li>
      </ul>

      <h2>Who else handles your data</h2>
      <p>We share data only with services that help us run deChat, and only what they need:</p>
      <ul>
        <li>
          <strong>Google</strong>, to sign you in.
        </li>
        <li>
          <strong>An SMS provider</strong> (Africa&apos;s Talking), to text you a code when you verify a phone number.
        </li>
        <li>
          <strong>Push services</strong> run by your browser or phone maker (such as Google, Apple or Mozilla), to deliver
          notifications.
        </li>
        <li>
          <strong>Hosting and storage providers</strong> that run our servers and store media and backups for us.
        </li>
      </ul>
      <p>
        Voice and video calls connect directly between devices where possible, or through our relay server when a network requires
        it. We don&apos;t record calls. We may disclose data if the law requires us to.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your account and messages while your account exists. If your account is deleted, we remove it and its data from our
        live systems; copies in our backups expire within 30 days.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>You can change your name, username and photo, and remove your phone number, at any time in the app.</li>
        <li>You can turn notifications off in the app or in your device settings.</li>
        <li>
          You can ask us for a copy of your data, or to delete your account, by messaging <strong>@dementa</strong> on deChat.
        </li>
        <li>
          You can remove deChat&apos;s access to your Google account at{" "}
          <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        Connections to deChat are encrypted (HTTPS). Login sessions are stored only as one-way hashes and phone verification codes are
        hashed. No system is perfectly secure, but we work to protect your data.
      </p>

      <h2>Children</h2>
      <p>deChat is not meant for children under 13, and we don&apos;t knowingly collect their data.</p>

      <h2>Changes</h2>
      <p>If we change this policy, we&apos;ll update the date above, and tell you in the app if the change is significant.</p>

      <h2>Contact</h2>
      <p>
        Questions? Message <strong>@dementa</strong> on deChat.
      </p>
    </LegalPage>
  );
}
