import type { Metadata, Viewport } from 'next';
import { colors } from '@workforce/tokens';
import { APPEARANCE_SCRIPT } from '@/lib/appearance-script';
import './globals.css';

export const metadata: Metadata = { title: 'Workforce Ops', robots: { index: false, follow: false } };
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: colors.main },
    { media: '(prefers-color-scheme: dark)', color: colors.night },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // data-look, data-color and data-theme are set before paint by the script below, so React must not complain about them.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Figtree:wght@500;600;700;800;900&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
