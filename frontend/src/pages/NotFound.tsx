import { Link } from "react-router-dom";

import { Message } from "@/components/Message";

export default function NotFound() {
  return (
    <Message title="Page not found">
      <p>There is nothing at this address.</p>
      <p><Link to="/" className="underline">Scan a repository</Link></p>
    </Message>
  );
}
