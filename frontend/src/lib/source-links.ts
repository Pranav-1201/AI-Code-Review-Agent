/** Links from a report to the repository's own pages. */

const FILE_PAGE: Record<string, { blob: string; line: (n: number) => string }> = {
  "github.com": { blob: "/blob/", line: (n) => `#L${n}` },
  "gitlab.com": { blob: "/-/blob/", line: (n) => `#L${n}` },
  "bitbucket.org": { blob: "/src/", line: (n) => `#lines-${n}` },
};

function parse(repoUrl: string): URL | null {
  try {
    const url = new URL(repoUrl);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** "github.com/owner/name": the address /repo/ and /badge/ use. */
export function repoAddress(repoUrl: string): string | null {
  const url = parse(repoUrl);
  return url && url.pathname.length > 1 ? url.host + url.pathname.replace(/\/$/, "") : null;
}

/** "owner/name", or the text itself when it is not an address. */
export function repoTitle(repoUrl: string): string {
  return parse(repoUrl)?.pathname.replace(/^\/|\/$/g, "") || repoUrl || "Repository";
}

/** The repository's page, or undefined when it is not a web address. */
export const repoPage = (repoUrl: string) => parse(repoUrl)?.href;

/** The file at the scanned commit. Undefined for a host with unknown pages. */
export function sourceUrl(
  repoUrl: string, commitSha: string | undefined, path: string, line?: number,
): string | undefined {
  const url = parse(repoUrl);
  const page = url && FILE_PAGE[url.host];
  if (!page || !commitSha) return undefined;
  const file = path.split("/").map(encodeURIComponent).join("/");
  return `${url.origin}${url.pathname.replace(/\/$/, "")}${page.blob}${commitSha}/${file}${line ? page.line(line) : ""}`;
}
