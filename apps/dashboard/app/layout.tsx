import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'HVAC Plus Operations | Demo',
  description: 'Operator dashboard for the HVAC Plus proof of concept. Synthetic data, simulated integrations.',
  robots: { index: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
