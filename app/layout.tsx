import type { Metadata, Viewport } from 'next';
import { Fraunces, IBM_Plex_Mono, IBM_Plex_Sans, Tiro_Devanagari_Hindi } from 'next/font/google';
import './globals.css';

const display = Fraunces({ subsets: ['latin'], variable: '--font-display', display: 'swap' });
const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });
const hindi = Tiro_Devanagari_Hindi({ subsets: ['devanagari'], weight: '400', variable: '--font-hindi', display: 'swap' });

export const metadata: Metadata = {
  title: 'Bahi: what your Solana wallet really made, in rupees',
  description: 'Paste a Solana wallet and see its real profit and loss in your own currency, priced trade by trade with CoinGecko data. Includes an India tax worksheet you can export.',
  openGraph: { title: 'Bahi', description: 'What your Solana wallet really made, in your own currency.', type: 'website' },
};
export const viewport: Viewport = { themeColor: '#8f1d1a', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable} ${hindi.variable}`}>
      <body>{children}</body>
    </html>
  );
}
