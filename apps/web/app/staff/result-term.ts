import "server-only";

import { notFound } from "next/navigation";
import { cache } from "react";
import { all } from "../server/express";
import { pageData, staffContext } from "../server/session";
import type { Term } from "./staff-api";

const listedTerms = cache(() => pageData("staff", () => all<Term>("academic/result-entry/terms")));

export async function resultTermContext(selected?: string, includeTerms = false) {
  const context = await pageData("staff", staffContext);
  if (context.term && (!selected || selected === context.term.id) && !includeTerms) return { ...context, terms: [] };
  const accessible = await listedTerms();
  const terms = context.term && !accessible.some(({ id }) => id === context.term?.id) ? [context.term, ...accessible] : accessible;
  const term = selected ? terms.find(({ id }) => id === selected) : context.term ?? terms[0];
  if (selected && !term) notFound();
  return { ...context, term, terms };
}
