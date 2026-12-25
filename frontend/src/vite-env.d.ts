/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where the API is on this origin. Defaults to /api. */
  readonly VITE_API_BASE?: string;
  /**
   * Absolute public origin, e.g. https://example.com. Empty until a domain
   * exists; canonical links, og:url and sitemap.xml all omit themselves rather
   * than emit a placeholder origin.
   */
  readonly VITE_SITE_URL?: string;
  /** Shown on the contact page. */
  readonly VITE_CONTACT_EMAIL?: string;
  /** Google Search Console verification token, when one has been issued. */
  readonly VITE_SEARCH_CONSOLE_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
