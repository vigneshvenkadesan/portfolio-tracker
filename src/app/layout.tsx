import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { GlidePathShell } from '../client/components/GlidePathShell.tsx';
import './globals.css';

export const metadata: Metadata = {
  title: 'GlidePath — Goal-Based Wealth & Portfolio Manager',
  description:
    'Goal-based personal finance and wealth management workspace with segregated portfolios, annual SIP step-ups, Equity-to-Debt glide paths, annual rebalancing, and AI-powered CAMS transaction extraction.',
  openGraph: {
    title: 'GlidePath — Goal-Based Wealth & Portfolio Manager',
    description:
      'Goal-based personal finance and wealth management workspace with segregated portfolios, annual SIP step-ups, Equity-to-Debt glide paths, annual rebalancing, and AI-powered CAMS transaction extraction.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'GlidePath — Goal-Based Wealth & Portfolio Manager',
    description:
      'Goal-based personal finance and wealth management workspace with segregated portfolios, annual SIP step-ups, Equity-to-Debt glide paths, annual rebalancing, and AI-powered CAMS transaction extraction.',
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&family=DM+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <GlidePathShell />
        {children}
      </body>
    </html>
  );
}
