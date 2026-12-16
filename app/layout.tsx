import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import Shell from "@/components/Shell";
import "./globals.css";

const bricolage = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", weight: ["500", "600", "700"] });
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: "PeopleCore",
  description: "Employees, attendance, leave and payroll in one place",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${bricolage.variable} ${figtree.variable}`}>
      <body className="font-sans bg-wash text-ink text-[15px] antialiased">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
