import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";

import { AccountMenu } from "@/components/AccountMenu";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ROUTES, SITE_NAME } from "@/lib/routes";

const linkClass =
  "flex min-h-10 items-center rounded-md px-1.5 text-sm sm:px-3 text-muted-foreground hover:text-foreground aria-[current]:font-medium aria-[current]:text-foreground";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      {/* Bypass blocks, WCAG 2.4.1. Hidden until it has the focus. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:text-primary-foreground"
      >
        Skip to main content
      </a>
      <header className="site-header sticky top-0 z-10 border-b border-border bg-background px-4 text-foreground print:hidden sm:px-6">
        <div className="mx-auto flex min-h-14 max-w-4xl flex-wrap items-center sm:gap-x-2">
          <NavLink to="/" end className="mr-auto flex min-h-10 items-center font-display text-lg font-bold">{SITE_NAME}</NavLink>
          <nav aria-label="Main">
            <ul className="flex">
              {ROUTES.filter((route) => route.inNav).map((route) => (
                <li key={route.path}><NavLink to={route.path} end className={linkClass}>{route.title}</NavLink></li>
              ))}
            </ul>
          </nav>
          <AccountMenu />
          <ThemeToggle />
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1 px-4 py-10 focus:outline-none sm:px-6 sm:py-14">
        {children}
      </main>
      <footer className="border-t border-border px-4 py-6 text-sm text-muted-foreground print:hidden sm:px-6">
        <nav aria-label="About this site" className="mx-auto max-w-4xl">
          <ul className="flex flex-wrap gap-x-6">
            {ROUTES.filter((route) => route.inFooter).map((route) => (
              <li key={route.path}><Link to={route.path} className="flex min-h-10 items-center hover:text-foreground">{route.title}</Link></li>
            ))}
          </ul>
        </nav>
      </footer>
    </div>
  );
}
