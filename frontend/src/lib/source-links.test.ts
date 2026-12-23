import { describe, expect, it } from "vitest";
import { repoAddress, repoPage, repoTitle, sourceUrl } from "./source-links";

const sha = "a".repeat(40);

describe("links to the repository", () => {
  it.each([
    ["https://github.com/o/r", `https://github.com/o/r/blob/${sha}/src/a%20b.py#L7`],
    ["https://gitlab.com/g/s/r", `https://gitlab.com/g/s/r/-/blob/${sha}/src/a%20b.py#L7`],
    ["https://bitbucket.org/o/r", `https://bitbucket.org/o/r/src/${sha}/src/a%20b.py#lines-7`],
  ])("points at the line on %s", (repo, expected) => {
    expect(sourceUrl(repo, sha, "src/a b.py", 7)).toBe(expected);
  });

  it("gives no link it cannot be sure of", () => {
    expect(sourceUrl("https://git.example.com/o/r", sha, "a.py")).toBeUndefined();
    expect(sourceUrl("https://github.com/o/r", undefined, "a.py")).toBeUndefined();
    expect(sourceUrl("javascript:alert(1)", sha, "a.py")).toBeUndefined();
    expect(repoPage("javascript:alert(1)")).toBeUndefined();
  });

  it("names the repository", () => {
    expect(repoAddress("https://gitlab.com/g/s/r")).toBe("gitlab.com/g/s/r");
    expect(repoTitle("https://github.com/pallets/click")).toBe("pallets/click");
    expect(repoAddress("local")).toBeNull();
    expect(repoTitle("local")).toBe("local");
  });
});
