import type { Metadata } from "next"
import { Fredoka, Nunito } from "next/font/google"
import "./globals.css"
import SessionGuard from "@/components/SessionGuard"
import { isDemoEnvironment } from "@/lib/demo-environment"

const fredoka = Fredoka({
  subsets: ["latin"],
  variable: "--font-fredoka",
})

const nunito = Nunito({
  subsets: ["latin"],
  variable: "--font-nunito",
})

export const metadata: Metadata = {
  title: "ReJoyce",
  description: "Mobile-first care workflow software",
  icons: { apple: { url: "/apple-touch-icon.png?v=rejoyce-sun", sizes: "180x180" } },
  ...(isDemoEnvironment ? { robots: { index: false, follow: false } } : {}),
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html
      lang="en"
      className={`${fredoka.variable} ${nunito.variable}`}
    >
      <head>
        {/* 📱 Progressive Web App */}
        <link rel="manifest" href="/manifest.json" />

        <meta
          name="theme-color"
          content="#7BC6CF"
        />

        <meta
          name="viewport"
          content="width=device-width, initial-scale=1"
        />

        <meta
          name="mobile-web-app-capable"
          content="yes"
        />

        <meta
          name="apple-mobile-web-app-status-bar-style"
          content="default"
        />
      </head>

      <body>
        {isDemoEnvironment && <aside className="bg-amber-100 px-4 py-2 text-center text-sm font-bold text-amber-950"><strong>ReJoyce demo sandbox.</strong> Fictional sample data only. Do not enter real child, family or staff information. <a className="underline" href="https://www.rejoyceapp.com">Go to ReJoyce</a></aside>}
        <SessionGuard>{children}</SessionGuard>
      </body>
    </html>
  )
}
