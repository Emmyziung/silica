import { SchoolResend } from "../school-registration";

export default async function SchoolEmailPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  return <SchoolResend initial={(await searchParams).kind === "decision" ? "decision" : "verification"} />;
}
