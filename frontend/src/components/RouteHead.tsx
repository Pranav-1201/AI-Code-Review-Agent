import { useLocation } from "react-router-dom";

import { useDocumentHead } from "@/hooks/useDocumentHead";
import { headFor } from "@/lib/head";

/** Applies the metadata of the current route to the document head, for every page. */
export function RouteHead() {
  useDocumentHead(headFor(useLocation().pathname));
  return null;
}
