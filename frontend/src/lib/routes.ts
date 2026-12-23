/**
 * The route table — the single source of truth for every path in the app.
 *
 * Five things need this list:
 *
 *   1. App.tsx          — which component renders at which path
 *   2. Layout.tsx       — the links in the top bar
 *   3. RouteHead        — per-page <title> and <meta name="description">
 *   4. vite-plugin-seo  — one <url><loc> per indexable path in sitemap.xml
 *   5. Caddyfile        — which paths get the SPA shell and which return 404
 *
 * Caddy cannot import TypeScript, so its copy is a genuine mirror. That is
 * exactly what routes.test.ts exists to police: change this file without
 * changing the Caddyfile and the test fails, naming both lists.
 *
 * ---------------------------------------------------------------------------
 * THIS FILE MUST NOT IMPORT ANYTHING.
 *
 * vite.config.ts imports it in Node, at build time, to generate the sitemap. A
 * React import, JSX, or `import.meta.env` access here turns that into a build
 * failure. The lazy component imports therefore stay in App.tsx, keyed by the
 * paths below. routes.test.ts asserts the import list is empty.
 * ---------------------------------------------------------------------------
 */

export type RouteMeta = {
  /**
   * URL path as React Router reads it. ":name" is one part of the path and "*"
   * is the rest. Caddy has "/r/*" for "/r/:id".
   */
  path: string;
  /**
   * Page name. The label in the top bar, and the <title> with the site name
   * after it.
   */
  title: string;
  /** <meta name="description">. Specific to the page; never filler. */
  description: string;
  /**
   * False keeps the path out of sitemap.xml and emits <meta name="robots"
   * content="noindex">. The path is still routed and still served — this is
   * about crawlers, not access.
   */
  indexable: boolean;
  /** In the bar at the top of every page, in the order of this list. */
  inNav: boolean;
};

export const SITE_NAME = "AI Code Review";

export const ROUTES: readonly RouteMeta[] = [
  {
    path: "/",
    title: "Scan",
    description:
      "Scan a public Git repository for security, code quality and dependency problems, and share the report.",
    indexable: true,
    inNav: true,
  },
  {
    path: "/r/:id",
    title: "Report",
    description:
      "The report of one scan: findings, files, dependencies and structure of a repository.",
    indexable: false,
    inNav: false,
  },
  {
    path: "/repo/*",
    title: "Newest report",
    description: "The newest report of a repository.",
    indexable: false,
    inNav: false,
  },
  {
    path: "/example/:name",
    title: "Example report",
    description: "A stored report of a real scan of a well-known repository.",
    indexable: false,
    inNav: false,
  },
  {
    path: "/scans",
    title: "My scans",
    description: "The scans started in this browser, with a link to each report.",
    indexable: false,
    inNav: true,
  },
];

/** The route an address belongs to, or undefined for an unknown one. */
export function routeFor(path: string): RouteMeta | undefined {
  return ROUTES.find(({ path: pattern }) =>
    new RegExp(`^${pattern.replace(/:\w+/g, "[^/]+").replace("*", ".+")}$`).test(path));
}
