import type { Metadata } from 'next';
import './globals.css';
import {connection} from 'next/server';
export const metadata: Metadata = { title: 'SAFAR Admin', description: 'SAFAR operations and driver administration', icons:{icon:'/safar-logo.png',apple:'/safar-logo.png'} };
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return <html lang="en"><body>{children}</body></html>;
}
