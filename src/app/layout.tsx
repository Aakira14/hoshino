import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hoshino — a little universe of conversations",
  description: "A cozy pixel-inspired messaging space."
};

export default function RootLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
