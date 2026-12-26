import { Link } from "react-router-dom";

import { Message } from "@/components/Message";

export default function NotFound() {
  return (
    <Message title="Page not found">
      <p>There is nothing at this address. If you followed a link to a report, check that you copied all of it.</p>
      <p><Link to="/" className="underline">Scan a repository</Link></p>
    </Message>
  );
}
