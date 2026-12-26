import { Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { Loader2 } from "lucide-react";
import { SessionProvider } from "@/context/SessionContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { Layout } from "@/components/Layout";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { RouteHead } from "@/components/RouteHead";
import { pageFor } from "@/lib/pages";
import { ROUTES } from "@/lib/routes";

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

/** Everything inside a router: the browser's in main.tsx, a fixed address in prerender.tsx. */
const App = () => (
  <ThemeProvider>
    <Toaster richColors position="top-right" />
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
              {[...ROUTES.map(({ path }) => path), "*"].map((path) => {
                const Page = pageFor(path);
                return <Route key={path} path={path} element={<Page />} />;
              })}
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </Layout>
    </SessionProvider>
  </ThemeProvider>
);

export default App;
