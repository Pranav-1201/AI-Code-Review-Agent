import { Link } from "react-router-dom";

import { Prose } from "@/components/Prose";
import { SOURCE_URL } from "@/lib/site";

export default function About() {
  return (
    <Prose
      title="About Repograde"
      lead="A report card for a public repository: one page that says what to fix first, with a link you can send to somebody."
    >
      <p>
        Repograde is built and run by Pranav Upadhyay. It is a personal project, not a company. It is
        free, and it has no advertisements.
      </p>
      <p>
        It began as a dashboard with fifteen pages. Most of them made the report harder to read, and
        some of the findings were wrong. This version has one page for a report, and{" "}
        <Link to="/method">says how often it is wrong</Link>.
      </p>
      <p>
        The code is open, under the MIT licence. You can{" "}
        <a href={SOURCE_URL}>read it, change it or run it yourself</a>. GitHub lists everybody who
        contributed.
      </p>
    </Prose>
  );
}
