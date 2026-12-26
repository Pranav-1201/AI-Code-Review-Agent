import { Link } from "react-router-dom";

import { Prose } from "@/components/Prose";

export default function FalseAlarms() {
  return (
    <Prose
      title="The day all five security findings were wrong"
      lead="We scanned Flask, a well-known web framework for Python. The report had five security findings. None of them was real."
    >
      <h2>One word was enough</h2>
      <p>
        All five said "Command Injection". The rule looked for a call named <code>run</code>, because{" "}
        <code>subprocess.run</code> can start a program. It never checked whose <code>run</code> it
        was. Four times it was <code>app.run()</code>, which starts Flask's own test server. Once it was
        a task that runs itself.
      </p>
      <p>
        Bandit, a security tool for Python, found no command injection in the same code. Our own
        tests had passed, because they only had the cases we had thought of.
      </p>
      <h2>Two tools can be wrong together</h2>
      <p>
        So we compared everything with other tools, on 14 repositories. Unused functions looked
        good: another tool, vulture, agreed with 57 of our 62 findings. Then we read all 62 by hand.
        Six were really unused.
      </p>
      <p>
        The other 56 are called by a framework, not by the code around them: a database migration, a
        setting, a task in a queue. Both tools look for a caller, and neither can see that one. They
        agreed because they share the mistake.
      </p>
      <h2>What changed</h2>
      <ul>
        <li>A rule follows where a name comes from before it says anything about it.</li>
        <li>A function that a framework could call is not reported. We miss a few real ones, and prefer that.</li>
        <li>We publish the numbers from before the fixes. The later ones are better, and they are about code we had already studied.</li>
        <li>Each number has a floor. A test stops a change that takes it lower.</li>
      </ul>
      <p>The numbers are on <Link to="/method">How it works</Link>.</p>
    </Prose>
  );
}
