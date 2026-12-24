import type { ReactNode } from "react";

/** A page with nothing to show: what happened, and what to do about it. */
export function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      {children}
    </section>
  );
}
