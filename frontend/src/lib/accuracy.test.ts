import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { ACCURACY, MEASURED } from "./accuracy";

const DOC = readFileSync(path.resolve(__dirname, "../../../docs/ACCURACY.md"), "utf8");
const share = (text: string) => (/^\d/.test(text) ? Number(text) : null);

it("the site publishes the numbers of docs/ACCURACY.md", () => {
  const rows = DOC.split(/\r?\n/)
    .filter((line) => /^\| .*\d\.\d{3}/.test(line))
    .map((line) => line.replace(/\*\*/g, "").split("|").slice(1, -1).map((cell) => cell.trim()))
    .map(([finding, against, p1, r1, p2, r2]) => ({
      finding, against,
      first: { precision: share(p1), recall: share(r1) }, now: { precision: share(p2), recall: share(r2) },
    }));
  expect(ACCURACY).toEqual(rows);
  expect(DOC.replace(/\s+/g, " ")).toContain(`on ${MEASURED.repositories} public Python repositories (${MEASURED.files} files)`);
  expect(DOC).toContain("Measured 2026-12-23");
});
