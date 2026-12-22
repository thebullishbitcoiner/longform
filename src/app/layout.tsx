import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Toaster } from "react-hot-toast";
import Header from "@/components/Header";
import { NostrProvider } from "@/contexts/NostrContext";
import { BlogProvider } from "@/contexts/BlogContext";
import { PlatformStatusProvider } from "@/contexts/PlatformStatusContext";
import { GlobalErrorHandler } from "@/components/GlobalErrorHandler";
import PullToRefresh from "@/components/PullToRefresh";
import TabBar from "@/components/TabBar";
import UpdateBanner from "@/components/UpdateBanner";
import AppScroll from "@/components/AppScroll";
import { AppRefreshProvider, RefreshBoundary } from "@/contexts/AppRefreshContext";
import "./globals.css";

const inter = Inter({ subsets: ["latin"] });

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#000000',
  // Expose safe-area insets (iPhone home indicator) for the bottom tab bar.
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: "Longform._",
  description: "A focused space for Nostr longform.",
  icons: {
    icon: [
      { url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  // iOS "Add to Home Screen": open full-screen with the app's name.
  appleWebApp: {
    capable: true,
    title: 'Longform',
    statusBarStyle: 'black',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <meta name="theme-color" content="#000000" />
      </head>
      <body className={inter.className}>
        <NostrProvider>
          <PlatformStatusProvider>
            <BlogProvider>
              <AppRefreshProvider>
              <GlobalErrorHandler />
              <PullToRefresh />
              <AppScroll>
                <Header />
                <RefreshBoundary>{children}</RefreshBoundary>
              </AppScroll>
              <TabBar />
              <UpdateBanner />
              <Toaster
              containerClassName="app-toaster"
              position="bottom-left"
              toastOptions={{
                style: {
                  background: '#18181b',
                  color: '#ffffff',
                  border: '1px solid #27272a',
                },
                success: {
                  iconTheme: {
                    primary: '#22c55e',
                    secondary: '#ffffff',
                  },
                },
                error: {
                  iconTheme: {
                    primary: '#ef4444',
                    secondary: '#ffffff',
                  },
                },
              }}
            />
              </AppRefreshProvider>
            </BlogProvider>
          </PlatformStatusProvider>
        </NostrProvider>
      </body>
    </html>
  );
}
