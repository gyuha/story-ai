import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@kfonts/ridi-batang/index.css";
import "./globals.css";
import { Toaster } from "../ui/parts.tsx";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "웹소설 작업실", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="ko"><body>{children}<Toaster /></body></html>;
}
