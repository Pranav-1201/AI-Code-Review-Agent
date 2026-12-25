import { Link } from "react-router-dom";

import { Prose } from "@/components/Prose";

export default function Privacy() {
  return (
    <Prose
      title="Privacy"
      lead="We keep what a report needs, and as little as possible about you. There is no advertising, no analytics and no tracking."
    >
      <h2>When you start a scan</h2>
      <ul>
        <li>The address of the repository, the report, and the code of the files in it. All of it was public already.</li>
        <li>A download of the repository, which makes the next scan of it faster. The oldest downloads are deleted when the server needs the space, not when a report is deleted.</li>
        <li>A cookie with a random number, so that "My scans" can show your scans. It ends after 90 days.</li>
        <li>Your network address, to limit the number of scans per person. It is deleted with the next scan after 24 hours.</li>
      </ul>
      <h2>When you sign in with GitHub</h2>
      <ul>
        <li>Your GitHub name, your GitHub number and the time of your first sign-in.</li>
        <li>A cookie that keeps you signed in for 30 days.</li>
      </ul>
      <p>
        We ask GitHub for no permissions, so it tells us only what everybody can see. We do not keep
        GitHub's access key, and we do not store your email address.
      </p>
      <h2>Server logs</h2>
      <p>
        The server notes each request with its time, its network address and the page. It also notes
        sign-ins and deleted accounts with the GitHub number. This helps to find faults and abuse. The
        oldest lines are overwritten when a log is full.
      </p>
      <h2>Who else gets something</h2>
      <ul>
        <li>GitHub, GitLab or Bitbucket: our server downloads the repository there. If you sign in, GitHub knows that you did.</li>
        <li>PyPI and OSV: our server asks them about the packages that a repository uses. They get names and versions, and nothing about you.</li>
      </ul>
      <p>We do not sell or share anything else. Your browser loads everything from this site.</p>
      <h2>Who sees a report</h2>
      <p>
        Anybody with its link. The newest report of a repository also opens with the address of the
        repository. A report does not say who asked for it.
      </p>
      <h2>How to delete it</h2>
      <p>
        Delete a scan under "My scans", or your account in the account menu. A report stays if
        somebody else asked for the same scan. Backups are made once a day and 7 are kept, so a copy
        is gone after about a week. Lines in the server logs stay until they are overwritten.
      </p>
      <p>
        We also delete old reports ourselves: each repository keeps its 10 newest, and the site 200
        in total. For anything else, see <Link to="/contact">Contact</Link>.
      </p>
      <p className="text-sm text-muted-foreground">Last changed on 26 December 2026.</p>
    </Prose>
  );
}
