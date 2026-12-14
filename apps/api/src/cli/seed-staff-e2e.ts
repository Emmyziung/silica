import { disconnectDatabase } from "../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../infrastructure/database/tenant-transaction.js";
import { hashPassword } from "../modules/auth/password/password.service.js";
import { requireE2eDatabase } from "./e2e-safety.js";
import { seedStaffDemo, staffDemos } from "./staff-demo-data.js";

export const E2E_PASSWORD = "Silica-E2E-Only-Password-2026!";
export const E2E_PARENT_EMAIL = "parent@staff-demo.example.test";

async function main() {
  requireE2eDatabase();
  const hashes = await Promise.all([hashPassword(E2E_PASSWORD), hashPassword(E2E_PASSWORD), hashPassword(E2E_PASSWORD)]);

  for (const demo of staffDemos) await seedStaffDemo(demo, hashes);

  const demo = staffDemos[0];
  await withTenantTransaction(demo.schoolId, async (db) => {
    const guardian = await db.user.create({
      data: {
        schoolId: demo.schoolId,
        role: "GUARDIAN",
        status: "ACTIVE",
        email: E2E_PARENT_EMAIL,
        normalizedEmail: E2E_PARENT_EMAIL,
        passwordHash: await hashPassword(E2E_PASSWORD),
        emailVerifiedAt: new Date(),
      },
      select: { id: true },
    });
    await db.academicStudent.update({
      where: { schoolId_id: { schoolId: demo.schoolId, id: demo.studentId } },
      data: { parentEmail: E2E_PARENT_EMAIL },
    });
    await db.academicGuardianLink.create({
      data: { schoolId: demo.schoolId, studentId: demo.studentId, guardianUserId: guardian.id },
    });
  });

  console.info("E2E fixtures seeded for both demo schools.");
}

main().catch((error: unknown) => {
  console.error("E2E fixture setup failed.", error);
  process.exitCode = 1;
}).finally(disconnectDatabase);
