import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react-swc";
import { build, type Plugin } from "vite";

import { ROUTES } from "./src/lib/routes";

/**
 * After the build: the public pages as HTML, sitemap.xml and the robots.txt
 * pointer.
 *
 *   index.html, method.html, ...  each indexable route, readable without JavaScript
 *   404.html                      the "not found" page
 *   app.html                      an empty page, for the routes with data in them
 *
 * The Caddyfile says which address gets which file.
 *
 * This imports src/lib/routes.ts in Node, which is why that file must not
 * import anything itself.
 */

export type SeoPluginOptions = {
  /**
   * Absolute public origin, e.g. "https://example.com". Empty means no sitemap,
   * because a crawler acts on wrong addresses.
   */
  siteUrl?: string;
};

/** src/prerender.tsx, which this file cannot import: it is for the browser's types. */
type Head = { title: string; description: string; canonical?: string; noindex?: boolean; verification?: string };
type Rendered = { render: (address: string) => Promise<string>; headFor: (address: string) => Head };

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Replaces exactly one match, so a change of index.html cannot go unnoticed. */
function swap(html: string, pattern: RegExp, text: string): string {
  if (html.match(new RegExp(pattern, "g"))?.length !== 1) throw new Error(`index.html must match ${pattern} once`);
  return html.replace(pattern, () => text);
}

function withHead(html: string, head: Head): string {
  const [title, description] = [escape(head.title), escape(head.description)];
  html = swap(html, /<title>.*<\/title>/, `<title>${title}</title>`);
  html = swap(html, /<meta name="description"[^>]*>/, `<meta name="description" content="${description}" />`);
  html = swap(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title}" />`);
  html = swap(html, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${description}" />`);
  const more = [
    head.noindex && '<meta name="robots" content="noindex" />',
    !head.noindex && head.canonical && `<link rel="canonical" href="${escape(head.canonical)}" />`,
    !head.noindex && head.canonical && `<meta property="og:url" content="${escape(head.canonical)}" />`,
    head.verification && `<meta name="google-site-verification" content="${escape(head.verification)}" />`,
  ].filter(Boolean).join("\n    ");
  return more ? swap(html, /<\/head>/, `  ${more}\n  </head>`) : html;
}

async function loadRenderer(root: string): Promise<Rendered> {
  // Inside node_modules, so that Node finds react there.
  const outDir = path.join(root, `node_modules/.prerender-${process.pid}`);
  await build({
    root, configFile: false, logLevel: "warn", publicDir: false,
    plugins: [react()],
    resolve: { alias: { "@": path.join(root, "src") } },
    build: {
      ssr: "src/prerender.tsx", outDir, emptyOutDir: true,
      // One file, because it is deleted as soon as it is loaded.
      rollupOptions: { output: { entryFileNames: "prerender.mjs", inlineDynamicImports: true } },
    },
  });
  try {
    // The query makes Node read the file again when one process builds twice.
    return await import(`${pathToFileURL(path.join(outDir, "prerender.mjs")).href}?${Date.now()}`);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

function sitemapXml(siteUrl: string): string {
  const urls = ROUTES.filter((route) => route.indexable)
    .map((route) => `  <url><loc>${siteUrl}${route.path}</loc></url>`)
    .join("\n");

  // No <lastmod>, <changefreq> or <priority>. lastmod would have to be either
  // the build timestamp (which lies — the page did not change) or maintained by
  // hand (which rots), and Google ignores the other two outright.
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

export function seoPlugin(options: SeoPluginOptions = {}): Plugin {
  const siteUrl = (options.siteUrl ?? "").replace(/\/+$/, "");
  const root = __dirname;
  let outDir = "";
  const dist = (name: string) => path.join(outDir, name);

  return {
    name: "repograde:seo",
    apply: "build",

    configResolved(config) {
      outDir = path.resolve(root, config.build.outDir);
    },

    async closeBundle() {
      const { render, headFor } = await loadRenderer(root);
      let shell = readFileSync(dist("index.html"), "utf8");
      // Most sites that show a card for a link ignore a relative image address.
      if (siteUrl) shell = shell.replace(/content="\/og-image\.png"/g, `content="${siteUrl}/og-image.png"`);

      const page = async (address: string) =>
        swap(withHead(shell, headFor(address)), /<div id="root"><\/div>/, `<div id="root">${await render(address)}</div>`);

      writeFileSync(dist("app.html"), swap(shell, /<\/head>/, '  <meta name="robots" content="noindex" />\n  </head>'));
      writeFileSync(dist("404.html"), await page("/404"));
      for (const { path: address, indexable } of ROUTES) {
        if (!indexable) continue;
        const name = address === "/" ? "index" : address.slice(1);
        mkdirSync(path.dirname(dist(name)), { recursive: true });
        writeFileSync(dist(`${name}.html`), await page(address));
      }

      if (!siteUrl) return;
      writeFileSync(dist("sitemap.xml"), sitemapXml(siteUrl), "utf8");
      if (existsSync(dist("robots.txt")) && !readFileSync(dist("robots.txt"), "utf8").includes("Sitemap:")) {
        appendFileSync(dist("robots.txt"), `\nSitemap: ${siteUrl}/sitemap.xml\n`, "utf8");
      }
    },
  };
}
