import type { DocumentHead } from "@/hooks/useDocumentHead";
import { SITE_NAME, routeFor } from "@/lib/routes";

/**
 * Absolute origin for canonical URLs, e.g. "https://example.com".
 *
 * Empty until the site has a domain. Everything that needs it is then left out,
 * because a wrong address is worse than none.
 */
const SITE_URL = (import.meta.env.VITE_SITE_URL ?? "").replace(/\/+$/, "");

const SEARCH_CONSOLE_TOKEN = import.meta.env.VITE_SEARCH_CONSOLE_TOKEN ?? "";

/** What the document head says at an address, in the browser and in the build. */
export function headFor(pathname: string): DocumentHead {
  const route = routeFor(pathname);
  const title = route?.title ?? "Page not found";
  return {
    // The home page has the name alone: in a search result that is the point.
    title: route?.path === "/" ? SITE_NAME : `${title} · ${SITE_NAME}`,
    description: route?.description ?? "The page you are looking for does not exist.",
    canonical: SITE_URL ? `${SITE_URL}${pathname}` : undefined,
    // Caddy answers an unknown address with a 404. A link inside the app has no
    // status, so the page says it too.
    noindex: !route?.indexable,
    verification: SEARCH_CONSOLE_TOKEN || undefined,
  };
}
