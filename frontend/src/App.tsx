import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { Loader2 } from "lucide-react";
import { SessionProvider } from "@/context/SessionContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { Layout } from "@/components/Layout";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { RouteHead } from "@/components/RouteHead";
import { ROUTES } from "@/lib/routes";

// The landing route stays eager: it is the first paint, and a loading
// fallback there would be a flash of nothing on every cold visit.
import Home from "@/pages/Home";

// Everything else is lazy: a report pulls in react-markdown, which the first
// page does not need.
// Keyed by path so App.tsx and routes.ts cannot disagree about which
// component belongs where. The lazy import() calls have to live here rather
// than in routes.ts, because vite.config.ts imports that file in Node to build
// the sitemap and it must therefore stay free of any import at all.
const PAGES: Record<string, ReturnType<typeof lazy>> = {
  "/r/:id": lazy(() => import("@/pages/Report")),
  "/repo/*": lazy(() => import("@/pages/RepoLatest")),
  "/example/:name": lazy(() => import("@/pages/Example")),
  "/scans": lazy(() => import("@/pages/MyScans")),
};

const NotFound = lazy(() => import("@/pages/NotFound"));

function RouteFallback() {
  return (
    // data-testid is for tests: other parts of a page have role="status" too.
    <div
      className="flex items-center justify-center py-24"
      role="status"
      aria-live="polite"
      data-testid="route-fallback"
    >
      <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" aria-hidden="true" />
      <span className="sr-only">Loading page</span>
    </div>
  );
}

const App = () => (
  <ThemeProvider>
      <Toaster richColors position="top-right" />
      <BrowserRouter>
          {/* One head manager for every route: the metadata is in routes.ts. */}
          <RouteHead />
          <SessionProvider>
          <Layout>
            {/* Boundary outside Suspense: a chunk that fails to download is a
                render-time throw, and this way it surfaces as the recoverable
                fallback instead of an unhandled rejection. */}
            <ErrorBoundary>
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  {ROUTES.map(({ path }) => {
                    // "/" stays eager: it is the first paint, and a loading
                    // fallback there would be a flash of nothing on every cold
                    // visit.
                    const Page = path === "/" ? Home : PAGES[path];
                    return <Route key={path} path={path} element={<Page />} />;
                  })}
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          </Layout>
          </SessionProvider>
      </BrowserRouter>
  </ThemeProvider>
);

export default App;
