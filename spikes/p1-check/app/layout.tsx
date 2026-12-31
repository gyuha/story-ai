export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="ko"><body style={{ font: "17px/2 serif", maxWidth: 680, margin: "40px auto", padding: "0 20px" }}>{children}</body></html>;
}
