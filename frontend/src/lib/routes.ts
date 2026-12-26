/**
 * The route table — the single source of truth for every path in the app.
 *
 * Five things need this list:
 *
 *   1. pages.ts         — which component renders at which path
 *   2. Layout.tsx       — the links at the top and the bottom
 *   3. head.ts          — per-page <title> and <meta name="description">
 *   4. vite-plugin-seo  — an HTML file and a sitemap entry per indexable path
 *   5. Caddyfile        — which file each path gets, and which paths return 404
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
 * failure. The lazy component imports therefore stay in pages.ts, keyed by the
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
   * False keeps the path out of sitemap.xml and the prerendered pages, and emits <meta name="robots"
   * content="noindex">. The path is still routed and still served — this is
   * about crawlers, not access.
   */
  indexable: boolean;
  /** In the bar at the top of every page, in the order of this list. */
  inNav: boolean;
  /** At the bottom of every page, in the order of this list. */
  inFooter: boolean;
};

export const SITE_NAME = "Repograde";

export const ROUTES: readonly RouteMeta[] = [
  {
    path: "/",
    title: "Scan",
    description:
      "Scan a public Git repository for security, code quality and dependency problems, and share the report.",
    indexable: true,
    inNav: true,
    inFooter: false,
  },
  {
    path: "/r/:id",
    title: "Report",
    description:
      "The report of one scan: findings, files, dependencies and structure of a repository.",
    indexable: false,
    inNav: false,
    inFooter: false,
  },
  {
    path: "/repo/*",
    title: "Newest report",
    description: "The newest report of a repository.",
    indexable: false,
    inNav: false,
    inFooter: false,
  },
  {
    path: "/example/:name",
    title: "Example report",
    description: "A stored report of a real scan of a well-known repository.",
    indexable: false,
    inNav: false,
    inFooter: false,
  },
  {
    path: "/scans",
    title: "My scans",
    description: "The scans you have started, with a link to each report.",
    indexable: false,
    inNav: true,
    inFooter: false,
  },
  {
    path: "/method",
    title: "How it works",
    description:
      "What Repograde checks in each language, how the score is made, and how often its findings are wrong.",
    indexable: true,
    inNav: false,
    inFooter: true,
  },
  {
    path: "/faq",
    title: "Questions",
    description:
      "Is my code stored, which languages are read, who can see a report, and other questions about Repograde.",
    indexable: true,
    inNav: false,
    inFooter: true,
  },
  {
    path: "/about",
    title: "About",
    description:
      "Who builds Repograde, and why.",
    indexable: true,
    inNav: false,
    inFooter: true,
  },
  {
    path: "/contact",
    title: "Contact",
    description:
      "How to report a wrong finding, a security problem, or ask about your data.",
    indexable: true,
    inNav: false,
    inFooter: true,
  },
  {
    path: "/privacy",
    title: "Privacy",
    description:
      "What Repograde stores when you scan a repository or sign in, for how long, and how to delete it.",
    indexable: true,
    inNav: false,
    inFooter: true,
  },
  {
    path: "/terms",
    title: "Terms",
    description:
      "What you can expect from Repograde, and what it expects from you.",
    indexable: true,
    inNav: false,
    inFooter: true,
  },
  {
    path: "/notes/false-alarms",
    title: "The day all five security findings were wrong",
    description:
      "A scan of Flask gave five security findings, and none was real. What went wrong, and what changed.",
    indexable: true,
    inNav: false,
    inFooter: false,
  },
];

/** The route an address belongs to, or undefined for an unknown one. */
export function routeFor(path: string): RouteMeta | undefined {
  return ROUTES.find(({ path: pattern }) =>
    new RegExp(`^${pattern.replace(/:\w+/g, "[^/]+").replace("*", ".+")}$`).test(path));
}
