import { Prose } from "@/components/Prose";
import { CONTACT_EMAIL, SOURCE_URL } from "@/lib/site";

export default function Contact() {
  return (
    <Prose title="Contact" lead="One person reads these messages. Expect an answer within a week.">
      <h2>A wrong finding, a problem or an idea</h2>
      <p>
        <a href={`${SOURCE_URL}/issues/new`}>Open an issue on GitHub</a>. For a wrong finding, add the
        link of the report and the name of the file. Issues are public.
      </p>
      <h2>A security problem in Repograde</h2>
      <p>
        <a href={`${SOURCE_URL}/security/policy`}>Report it privately on GitHub</a>, not in an issue.
      </p>
      <h2>Your data, or a report about your repository</h2>
      {CONTACT_EMAIL ? (
        <p>Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</p>
      ) : (
        <p>
          You can delete your own scans under "My scans", and your account in the account menu. For
          anything else, <a href={`${SOURCE_URL}/issues/new`}>open an issue</a> without personal
          details in it.
        </p>
      )}
    </Prose>
  );
}
