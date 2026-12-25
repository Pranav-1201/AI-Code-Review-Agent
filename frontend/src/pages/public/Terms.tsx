import { Link } from "react-router-dom";

import { Prose } from "@/components/Prose";

export default function Terms() {
  return (
    <Prose title="Terms" lead="Repograde is free. Use it fairly, and check its findings before you rely on them.">
      <h2>What you can expect</h2>
      <ul>
        <li>The site comes as it is, without a guarantee. It can be slow, change or stop.</li>
        <li>Findings can be wrong, and problems can be missed. A good score is not a security review.</li>
        <li>As far as the law allows, we are not liable for damage from using the site or a report.</li>
      </ul>
      <h2>What we expect from you</h2>
      <ul>
        <li>Scan repositories that you are allowed to download.</li>
        <li>Do not try to get around the limits, disturb the site or use it to harm somebody.</li>
        <li>Do not present a report as a judgement about a person.</li>
      </ul>
      <p>We can delete a report or block an address when this is not respected.</p>
      <h2>Code and reports</h2>
      <p>
        The code in a report belongs to its authors, under the licence of its repository. You can share
        a report. Anybody with its link can read it.
      </p>
      <h2>Changes</h2>
      <p>
        If these terms change, the date below changes too. What we store is described
        under <Link to="/privacy">Privacy</Link>, and questions go to <Link to="/contact">Contact</Link>.
      </p>
      <p className="text-sm text-muted-foreground">Last changed on 26 December 2026.</p>
    </Prose>
  );
}
