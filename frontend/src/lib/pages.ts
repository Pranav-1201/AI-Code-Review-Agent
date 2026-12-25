import { lazy, type ComponentType } from "react";

import { routeFor } from "@/lib/routes";
// The first page is not lazy: a loading message there would show on every visit.
import Home from "@/pages/Home";

type Loader = () => Promise<{ default: ComponentType }>;

/** By the paths of routes.ts, which cannot import anything itself. */
const LOADERS: Record<string, Loader> = {
  "/": () => Promise.resolve({ default: Home }),
  "/r/:id": () => import("@/pages/Report"),
  "/repo/*": () => import("@/pages/RepoLatest"),
  "/example/:name": () => import("@/pages/Example"),
  "/scans": () => import("@/pages/MyScans"),
  "/method": () => import("@/pages/public/Method"),
  "/faq": () => import("@/pages/public/Faq"),
  "/notes/false-alarms": () => import("@/pages/public/FalseAlarms"),
  "/about": () => import("@/pages/public/About"),
  "/contact": () => import("@/pages/public/Contact"),
  "/privacy": () => import("@/pages/public/Privacy"),
  "/terms": () => import("@/pages/public/Terms"),
  "*": () => import("@/pages/NotFound"),
};

const pages: Record<string, ComponentType> = Object.fromEntries(
  Object.entries(LOADERS).map(([path, load]) => [path, path === "/" ? Home : lazy(load)]));

export const pageFor = (path: string): ComponentType => pages[path];

/**
 * Loads the page of an address before the first render. The build uses it to
 * write HTML. The browser uses it when that HTML is on the screen, which would
 * otherwise give way to a loading message for a moment.
 */
export async function preload(address: string): Promise<void> {
  const path = routeFor(address)?.path ?? "*";
  pages[path] = (await LOADERS[path]()).default;
}
