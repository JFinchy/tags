// Import Tailwind CSS for the web app
import './globals.css';
// Import UI package CSS
import '@tag-manager/ui/index.css';

// Import client components
import { StagewiseToolbar } from '@stagewise/toolbar-next';
import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { Navigation } from '../components/navigation';

const geistSans = localFont({
  src: './fonts/GeistVF.woff',
  variable: '--font-geist-sans',
});
const geistMono = localFont({
  src: './fonts/GeistMonoVF.woff',
  variable: '--font-geist-mono',
});

export const metadata: Metadata = {
  title: 'Tag Manager - Smart Tab Organization',
  description: 'Organize your tabs with intelligent workspaces, tagging, and automation',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-gray-50 min-h-screen`}
      >
        <StagewiseToolbar
          config={{
            plugins: [], // Add your custom plugins here
          }}
        />
        <Navigation />
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}
