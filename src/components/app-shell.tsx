"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CandlestickChart, ScatterChart, TableProperties, TerminalSquare } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Leaderboard", short: "Ranks", icon: TableProperties },
  { href: "/pareto", label: "Pareto & lift", short: "Pareto", icon: ScatterChart },
  { href: "/replay", label: "Episode replay", short: "Replay", icon: CandlestickChart },
  { href: "/console", label: "Run console", short: "Console", icon: TerminalSquare },
] as const;

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border bg-background/85 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-6 px-4 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="TradeBench home">
            <Image
              src="/icon.png"
              alt=""
              width={28}
              height={28}
              priority
              className="size-7 rounded-[7px] ring-1 ring-border"
            />
            <span className="font-display text-[17px] font-extrabold tracking-[-0.03em]">
              TradeBench
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden h-full items-stretch gap-1 md:flex">
            {NAV.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex items-center gap-2 px-3 text-[13.5px] font-medium transition-colors",
                    active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <item.icon aria-hidden className="size-4" />
                  {item.label}
                  <span
                    aria-hidden
                    className={cn(
                      "absolute inset-x-3 -bottom-px h-[2px] rounded-full",
                      active ? "bg-primary" : "bg-transparent"
                    )}
                  />
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto hidden items-center gap-2 text-[12px] text-subtle-foreground lg:flex">
            <span className="num">pack-v1</span>
            <span aria-hidden>·</span>
            <span>Deterministic, anonymized regimes</span>
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 sm:px-6 md:pb-16">
        {children}
      </main>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        <ul className="grid grid-cols-4">
          {NAV.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium",
                    active ? "text-primary" : "text-muted-foreground"
                  )}
                >
                  <item.icon aria-hidden className="size-5" />
                  {item.short}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
