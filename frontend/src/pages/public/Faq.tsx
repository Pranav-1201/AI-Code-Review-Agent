import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Disclosure } from "@/components/Disclosure";
import { Prose } from "@/components/Prose";

const QUESTIONS: { question: string; answer: ReactNode }[] = [
  { question: "Is my code stored?", answer: <>
    Yes. A report shows the code of each file it is about, and that copy goes when the report is
    deleted. The server also keeps a download of the repository, so that the next scan is faster,
    until it needs the space. Only public repositories can be scanned. See{" "}
    <Link to="/privacy">Privacy</Link>.
  </> },
  { question: "Can I scan a private repository?", answer:
    "No. Repograde never asks GitHub for access to your repositories, also not when you sign in." },
  { question: "Which languages does it read?", answer: <>
    Python gets all checks. JavaScript and TypeScript get complexity and npm packages. Java, C and
    C++ files are listed, and only repeated code is checked. <Link to="/method">What it checks</Link>.
  </> },
  { question: "Does an AI write the findings?", answer:
    "No. Fixed rules find each problem and write each sentence. No code is sent to an AI service." },
  { question: "Why is this finding wrong?", answer: <>
    A rule knows a pattern, not your reasons. <Link to="/method">We publish how often that happens</Link>.
    If you <Link to="/contact">tell us</Link>, we can turn your case into a test.
  </> },
  { question: "Why did it miss a problem?", answer: <>
    Many problems have no pattern, and we leave out a finding when we are not sure enough. A clean
    report does not prove that code is safe.
  </> },
  { question: "How is the score computed?", answer: <>
    From maintainability, security, documentation and simplicity.{" "}
    <Link to="/method">How it works</Link> has the weights.
  </> },
  { question: "Who can see my report?", answer:
    "Anybody with its link. The newest report of a repository can also be opened by the repository's address. A report never says who asked for it." },
  { question: "How long does a report stay?", answer:
    "We keep the 10 newest reports of a repository, and 200 in total. Older ones are deleted. Their links stay, and offer to scan the same commit again." },
  { question: "Somebody else scanned my repository. Can you delete the report?", answer: <>
    Yes, together with our download of the repository. <Link to="/contact">Write to us</Link> with the
    link of the report.
  </> },
  { question: "How many scans can I start?", answer:
    "50 in 24 hours, and 3 at the same time. Scans run one after another, so you may have to wait for others." },
];

export default function Faq() {
  return (
    <Prose title="Questions" lead="Short answers to what people ask first.">
      <div className="border-t border-border">
        {QUESTIONS.map(({ question, answer }) => (
          <Disclosure key={question} title={question}><p>{answer}</p></Disclosure>
        ))}
      </div>
    </Prose>
  );
}
