import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'JobFill',
  description: 'Career profiles and screening-answer library for job applications.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0a0c10',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
