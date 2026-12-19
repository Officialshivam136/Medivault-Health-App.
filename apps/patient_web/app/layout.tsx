import type { Metadata } from "next";
import "./styles.css";
export const metadata: Metadata = {
  title: "MediVault | Health workspace",
  description:
    "Your personal health records, medications and sharing preferences.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
