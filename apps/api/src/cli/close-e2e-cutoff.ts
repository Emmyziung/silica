import { disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../infrastructure/database/tenant-transaction.js";
import { serializeOperationalError } from "../infrastructure/logging/operational-error.js";
import { requireE2eDatabase } from "./e2e-safety.js";
import { staffDemos } from "./staff-demo-data.js";

async function main() {
  requireE2eDatabase();
  const { schoolId, termId } = staffDemos[0];
  await withTenantTransaction(schoolId, (db) => db.academicTerm.update({
    where: { schoolId_id: { schoolId, id: termId } },
    data: { teacherEntryClosesAt: new Date(Date.now() - 60_000) },
  }));
  console.info("E2E score-entry cutoff closed.");
}

main().catch((error: unknown) => {
  console.error("Could not close the E2E cutoff.", serializeOperationalError(error));
  process.exitCode = 1;
}).finally(disconnectDatabase);
