/** Runs in Node during the build, for vite-plugin-seo.ts. */
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";

import App from "./App";
import { preload } from "./lib/pages";

export { headFor } from "./lib/head";

export async function render(address: string): Promise<string> {
  await preload(address);
  return renderToStaticMarkup(<StaticRouter location={address}><App /></StaticRouter>);
}
