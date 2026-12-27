import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Samadhan AI | Grievance portal",
  description: "Submit a grievance and track your case.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
