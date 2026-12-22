import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy — Fast Food Delivery Near You",
  description:
    "Order delicious meals from top local restaurants across India. Personalized dietary filters, live order tracking, voice ordering, and group baskets.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#f7f6f2] text-[#16171d] antialiased selection:bg-[#ff6b35]/20">
        {children}
      </body>
    </html>
  );
}

