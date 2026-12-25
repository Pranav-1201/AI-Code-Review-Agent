import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Disclosure } from "@/components/Disclosure";
import { Prose } from "@/components/Prose";
import { ACCURACY, MEASURED, type Share } from "@/lib/accuracy";
import { SOURCE_URL } from "@/lib/site";

const LANGUAGES = [
  { name: "Python", gets: "All checks: security, unused code, complexity, documentation and known vulnerabilities in dependencies." },
  { name: "JavaScript and TypeScript", gets: "Complexity of each function, and known vulnerabilities in npm packages. No security checks of the code." },
  { name: "Java, C and C++", gets: "Repeated code only. These files are listed, and their score says nothing about quality." },
];

const percent = (value: number | null) => (value === null ? "–" : `${Math.round(value * 100)}%`);

/** Text between backticks is code. */
const withCode = (text: string): ReactNode[] =>
  text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

function Table({ caption, pick }: { caption: string; pick: (row: (typeof ACCURACY)[number]) => Share }) {
  const rows = ACCURACY.filter((row) => pick(row).precision !== null);
  return (
    <table className="w-full text-left text-sm">
      <caption className="pb-2 text-left text-muted-foreground">{caption}</caption>
      <thead>
        <tr className="border-b border-border">
          <th scope="col" className="py-2 pr-3 font-medium">Finding</th>
          <th scope="col" className="py-2 pr-3 text-right font-medium">Correct</th>
          <th scope="col" className="py-2 text-right font-medium">Found</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.finding} className="border-b border-border align-top">
            <th scope="row" className="py-2 pr-3 font-normal">
              {withCode(row.finding)}
              <span className="block text-muted-foreground">
                {row.against === "read by hand" ? row.against : `compared with ${row.against}`}
              </span>
            </th>
            <td className="py-2 pr-3 text-right tabular-nums">{percent(pick(row).precision)}</td>
            <td className="py-2 text-right tabular-nums">{percent(pick(row).recall)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Method() {
  return (
    <Prose
      title="How it works, and how often it is wrong"
      lead="Repograde reads code with fixed rules. The same code gives the same findings each time, and no AI model decides anything."
    >
      <h2>What it checks</h2>
      <dl className="space-y-4">
        {LANGUAGES.map(({ name, gets }) => (
          <div key={name}><dt className="font-medium">{name}</dt><dd className="text-muted-foreground">{gets}</dd></div>
        ))}
      </dl>
      <p>It never runs the code of a repository. It reads the files of one commit, up to 2,000 of them.</p>
      <p>Known vulnerabilities come from a public list that grows, so a later scan of the same commit can show more of them.</p>

      <h2>How often it is right</h2>
      <p>
        We ran it on {MEASURED.repositories} public Python repositories ({MEASURED.files} files) that it had never
        seen, and compared the result with tools that other people wrote.
      </p>
      <Table caption={`First contact, measured on ${MEASURED.date}`} pick={(row) => row.first} />
      <p className="text-sm text-muted-foreground">
        Correct: the share of our findings that the other tool confirms. Found: the share of its
        findings that we report too.
      </p>
      <p>
        Nine of ten unused functions were wrong. We have changed that since.{" "}
        <Link to="/notes/false-alarms">What went wrong, and why we nearly missed it</Link>.
      </p>
      <div className="border-t border-border">
        <Disclosure title="The numbers after the fixes">
          <Table caption="The same repositories, so these flatter the tool" pick={(row) => row.now} />
        </Disclosure>
        <Disclosure title="How to read these numbers">
          <ul>
            <li>The other tool is a yardstick, not the truth. A disagreement counts against us, even where we are arguably right.</li>
            <li>
              Command injection has two rows. The first accepts any warning about a started program.
              The second accepts only a warning about a shell. The gap is calls without a shell,
              which we report as Low.
            </li>
            <li>Some rows are small: 23 weak hashes, 11 uses of <code>eval</code> and similar, 6 unused functions.</li>
            <li>We have not measured severity, JavaScript, TypeScript or the check of dependencies.</li>
          </ul>
        </Disclosure>
        <Disclosure title="What it misses">
          <ul>
            <li>A mistake in what the program is meant to do. It knows patterns, not your intention.</li>
            <li>An unused function whose name also appears in a string, or that another package wraps.</li>
            <li>Names brought in with <code>from x import *</code>.</li>
            <li>A known vulnerability, when the repository does not say which version it uses.</li>
            <li>Every security problem in a language other than Python.</li>
          </ul>
        </Disclosure>
        <Disclosure title="How the score is made">
          <p>The health score is from 0 to 100, over the files that are not tests:</p>
          <ul className="mt-3">
            <li>35% maintainability: the average score of the files.</li>
            <li>
              25% security: the kinds of security problem in each file. We look for them in Python
              only, so a repository in another language gets all of this part, unchecked. Vulnerable
              packages do not change the score.
            </li>
            <li>
              20% documentation: the share of functions and classes with a docstring. We count this in
              Python only, so a repository in another language gets nothing for this part.
            </li>
            <li>20% simplicity: the average complexity of a function.</li>
          </ul>
          <p className="mt-3">A high score means that these checks found little. It does not mean that the code is safe.</p>
        </Disclosure>
      </div>
      <p>
        <a href={`${SOURCE_URL}/blob/main/docs/ACCURACY.md`}>The full measurement</a> has the exact
        numbers, the list of repositories and the command that repeats it.
      </p>
    </Prose>
  );
}
