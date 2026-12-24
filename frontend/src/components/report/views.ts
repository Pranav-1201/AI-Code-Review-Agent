export const VIEWS = [
  { id: "summary", label: "Summary" },
  { id: "findings", label: "Findings" },
  { id: "files", label: "Files" },
  { id: "dependencies", label: "Dependencies" },
  { id: "structure", label: "Structure" },
] as const;

export type ViewId = (typeof VIEWS)[number]["id"];

/** The section an address names. Anything else is the summary. */
export function viewFrom(params: URLSearchParams): ViewId {
  const asked = params.get("view");
  return VIEWS.find((view) => view.id === asked)?.id ?? "summary";
}

/** The query string for a section, with its own settings. */
export function viewLink(view: ViewId, settings: Record<string, string> = {}): string {
  return `?${new URLSearchParams({ view, ...settings })}`;
}

export const scoreClass = (score: number) =>
  score >= 80 ? "text-primary" : score >= 60 ? "text-warning" : "text-destructive";

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en")} ${count === 1 ? one : many}`;
}
