import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Get deChat · Android",
  description: "Download the deChat app for Android.",
};

const APK = "/apps/dechat.apk";
const VERSION = "1.0.0";

export default function AppsPage() {
  return (
    <main className="min-h-dvh bg-black text-white">
      <section className="gradient-home rounded-b-[30px] px-6 pb-14 pt-16">
        <div className="mx-auto max-w-md">
          <p className="text-sm font-semibold tracking-wide text-white/80">deChat</p>
          <h1 className="mt-10 text-[44px] font-semibold leading-[1.02] tracking-[-1.5px]">
            Get deChat
            <br />
            on Android
          </h1>
          <p className="mt-4 text-[15px] text-white/80">
            Private, end-to-end encrypted chat — now as a native Android app.
            Download the APK below and install it on your phone.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-md px-6 py-10">
        <a
          href={APK}
          download
          className="flex items-center justify-center rounded-[24px] bg-white px-6 py-4 text-[15px] font-semibold text-black transition active:scale-[0.99]"
        >
          Download for Android · {VERSION}
        </a>
        <p className="mt-3 text-center text-[12px] text-white/45">
          .apk · about 54&nbsp;MB · Android 7.0+
        </p>

        <div className="mt-10 rounded-[20px] bg-ui-field p-5 ring-1 ring-white/10">
          <h2 className="text-[15px] font-semibold">How to install</h2>
          <ol className="mt-3 space-y-2.5 text-[13.5px] text-white/70">
            <li>1. Tap <span className="text-white">Download for Android</span> above.</li>
            <li>
              2. Open the downloaded file. Android may ask you to allow installing
              apps from your browser — tap <span className="text-white">Settings</span>{" "}
              and turn on <span className="text-white">Allow from this source</span>.
            </li>
            <li>3. Tap <span className="text-white">Install</span>, then <span className="text-white">Open</span>.</li>
            <li>4. Sign in with your deChat account and set your PIN.</li>
          </ol>
        </div>

        <p className="mt-8 text-center text-[12px] text-white/40">
          Prefer the web app?{" "}
          <a href="/" className="text-[var(--accent)] underline-offset-2 hover:underline">
            Open deChat in your browser
          </a>
        </p>
      </section>
    </main>
  );
}
