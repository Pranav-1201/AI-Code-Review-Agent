import type { ReactNode } from "react";

/** A page of text: one heading, one sentence that says it all, then the rest. */
export function Prose({ title, lead, children }: { title: string; lead: ReactNode; children?: ReactNode }) {
  return (
    <article className="mx-auto max-w-2xl space-y-5 leading-relaxed [&_:is(p,li)_a]:text-link [&_:is(p,li)_a]:underline [&_h2]:pt-7 [&_h2]:text-xl [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <p className="text-lg text-muted-foreground">{lead}</p>
      {children}
    </article>
  );
}
