import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Pwa } from "@/components/pwa";
import { UploadTray } from "@/components/upload-tray";
import { WebVitals } from "@/components/web-vitals";
import { APPEARANCE_BOOT, THEME_BOOT } from "@/lib/themes";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "deChat",
  description: "Private, real-time chat with your circle.",
  applicationName: "deChat",
  appleWebApp: { capable: true, title: "deChat", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  viewportFit: "cover",
  width: "device-width",
  initialScale: 1,
  // Behave like a native app: no pinch or input-focus zoom.
  maximumScale: 1,
  userScalable: false,
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT + ";" + APPEARANCE_BOOT }} />
      </head>
      <body>
        {children}
        <Pwa />
        <UploadTray />
        <WebVitals />
      </body>
    </html>
  );
}
