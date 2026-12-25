import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.tsx";
import { preload } from "./lib/pages";
import "./index.css";

const root = document.getElementById("root")!;

async function start() {
  // This page came as HTML (vite-plugin-seo.ts). The same page replaces it at
  // once. It is not hydrated, because the HTML cannot know the saved theme.
  // When the page does not load, the error page says so.
  if (root.hasChildNodes()) await preload(window.location.pathname).catch(() => {});
  createRoot(root).render(<BrowserRouter><App /></BrowserRouter>);
}

start();
