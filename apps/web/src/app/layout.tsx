import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'OrionPay Flow Monitor',
  description: 'Dashboard em tempo real da arquitetura de adquirência OrionPay',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body className="antialiased bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
