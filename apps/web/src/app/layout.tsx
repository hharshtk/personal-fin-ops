import type { Metadata, Viewport } from "next";
import { Anek_Latin } from "next/font/google";
import { color } from "@myfinancespace/tokens";
import "./myfinancespace.css";
import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { AppLoading } from "@/components/shell/AppLoading";
import { APPEARANCE_SCRIPT } from "@/components/shell/appearance-script";

const anek = Anek_Latin({
  variable: "--font-anek",
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://myfinancespace.com"),
  title: {
    default: "MyFinanceSpace · Overview",
    template: "%s · MyFinanceSpace",
  },
  description: "Your complete financial position, commitments and wealth in one connected workspace.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: color.light.paper },
    { media: "(prefers-color-scheme: dark)", color: color.dark.paper },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-IN" className={`${anek.variable} antialiased`} data-theme="light" data-density="comfortable" data-rail="open" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
      </head>
      <body>
        {/* The shell reads the URL, which a dynamic route like /accounts/[id] only knows per request. */}
        <Suspense fallback={<AppLoading />}>
          <AppShell>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
