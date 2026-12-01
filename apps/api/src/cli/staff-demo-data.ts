import { managementDatabase } from "../infrastructure/database/client.js";
import { lockSchoolStatus } from "../infrastructure/database/school-auth-lock.js";
import { withTenantTransaction } from "../infrastructure/database/tenant-transaction.js";
import { AcademicCreditRepository } from "../modules/academic/credits/academic-credit.repository.js";

const demoAccounts = (domain: string) => [
  { email: `school-admin@${domain}`, role: "SCHOOL_ADMIN", name: "Demo School Admin" },
  { email: `subject-teacher@${domain}`, role: "TEACHER", name: "Demo Subject Teacher" },
  { email: `class-teacher@${domain}`, role: "TEACHER", name: "Demo Class Teacher" },
] as const;

export const staffDemos = [
  {
    slug: "silica-staff-demo", name: "Silica Staff Demo", className: "JSS 1A", subjectName: "Mathematics",
    schoolId: "e2770618-8234-43fe-8ceb-1cf7b99029b1", academicSessionId: "0d0be81a-8578-4ee0-b666-33d83e360342",
    termId: "2e11d741-e35c-4b22-84c5-9940ab24dd56", studentId: "694ecc70-d86f-4d64-b988-4ecaf4a0161c",
    studentName: "Demo", admissionNumber: "DEMO-001", accounts: demoAccounts("staff-demo.example.test"),
  },
  {
    slug: "silica-staff-demo-two", name: "Silica Staff Demo Two", className: "JSS 2B", subjectName: "English",
    schoolId: "93ab05a6-e550-44db-a147-cc9efaf13b61", academicSessionId: "3e6b02d7-a083-4bde-a01c-a8290cecdaf4",
    termId: "866e05a4-9517-4486-ab66-525c10cca27c", studentId: "cc2cfc6e-c786-4874-8a25-364586748d07",
    studentName: "Second Demo", admissionNumber: "DEMO-TWO-001", accounts: demoAccounts("staff-demo-two.example.test"),
  },
] as const;

type StaffDemo = (typeof staffDemos)[number];
type PasswordHashes = readonly [string, string, string];

export async function seedStaffDemo(demo: StaffDemo, passwordHashes: PasswordHashes) {
  const { slug, name, schoolId, termId, studentId } = demo;
  await managementDatabase.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${slug}, 0))`;
    const existing = await db.school.findUnique({ where: { slug }, select: { id: true, status: true } });
    if (!existing) {
      await db.school.create({ data: { id: schoolId, name, slug,
        status: "ACTIVE", timezone: "Africa/Lagos" } });
    } else if (existing.id !== schoolId || existing.status !== "ACTIVE") {
      throw new Error("The demo slug belongs to a different or inactive school.");
    }
  });

  await seedSchoolRecords(demo, passwordHashes);

  const spareReference = `local-staff-demo-spare-${schoolId}`;
  const alreadyPrepared = await managementDatabase.$transaction(async (db) => {
    await db.$queryRaw`SELECT set_config('app.current_tenant_id', ${schoolId}, true)`;
    const credits = new AcademicCreditRepository(db, schoolId, termId);
    await credits.lockBudget();
    const paymentReference = `local-staff-demo-${schoolId}`;
    if (!await credits.grant(paymentReference)) await credits.recordGrant({ paymentReference, quantity: 1 });
    return Boolean(await credits.grant(spareReference));
  });
  if (alreadyPrepared) return;

  await withTenantTransaction(schoolId, async (db) => {
    const credits = new AcademicCreditRepository(db, schoolId, termId);
    await credits.lockBudget();
    if (!await credits.activation(studentId) && await credits.activeEnrollment(studentId)) {
      await credits.activate(studentId);
    }
  });
  await managementDatabase.$transaction(async (db) => {
    await db.$queryRaw`SELECT set_config('app.current_tenant_id', ${schoolId}, true)`;
    const credits = new AcademicCreditRepository(db, schoolId, termId);
    await credits.lockBudget();
    if (!await credits.grant(spareReference)) await credits.recordGrant({ paymentReference: spareReference, quantity: 1 });
  });
}

function seedSchoolRecords(demo: StaffDemo, passwordHashes: PasswordHashes) {
  const { slug, schoolId, termId, academicSessionId, studentId, accounts } = demo;
  return withTenantTransaction(schoolId, async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${slug}, 0))`;
    if (await lockSchoolStatus(db, schoolId) !== "ACTIVE") throw new Error("The demo school is inactive.");
    const existing = await db.academicSession.findUnique({ where: { schoolId_id: { schoolId, id: academicSessionId } }, select: { id: true } });
    if (existing) return;

    const now = new Date();
    const calendarDay = (offset: number) => {
      const date = new Date(now.toISOString().slice(0, 10));
      date.setUTCDate(date.getUTCDate() + offset);
      return date;
    };
    await db.academicSession.create({
      data: { id: academicSessionId, schoolId, name: "Staff Demo Academic Year", startsOn: calendarDay(-30), endsOn: calendarDay(210) },
    });
    const period = { schoolId, academicSessionId };
    await db.academicTerm.create({ data: {
      ...period, id: termId, name: "Demo First Term", startsOn: calendarDay(-30), endsOn: calendarDay(14), status: "ACTIVE",
    } });
    await db.academicTerm.create({ data: { ...period, name: "Demo Second Term", startsOn: calendarDay(30), endsOn: calendarDay(120) } });

    async function createAccount(index: 0 | 1 | 2) {
      const { email, role } = accounts[index];
      return db.user.create({ data: { schoolId, email, normalizedEmail: email, role, status: "ACTIVE",
        emailVerifiedAt: now, passwordHash: passwordHashes[index] }, select: { id: true } });
    }
    const administrator = await createAccount(0);
    const subjectTeacher = await createAccount(1);
    const classTeacher = await createAccount(2);
    const subjectStaff = await db.academicStaff.create({ data: {
      schoolId, userId: subjectTeacher.id, displayName: accounts[1].name,
    } });
    const classStaff = await db.academicStaff.create({ data: {
      schoolId, userId: classTeacher.id, displayName: accounts[2].name,
    } });

    const classroom = await db.academicClass.create({ data: { schoolId, name: demo.className } });
    const subject = await db.academicSubject.create({ data: { schoolId, name: demo.subjectName } });
    const placement = { schoolId, termId, classId: classroom.id };
    const offering = await db.academicSubjectOffering.create({ data: { ...placement, subjectId: subject.id } });
    await db.academicTeachingAssignment.createMany({ data: [
      { ...placement, staffId: subjectStaff.id, subjectOfferingId: offering.id, startedById: administrator.id },
      { ...placement, staffId: classStaff.id, startedById: administrator.id },
    ] });
    await db.academicStudent.create({
      data: { id: studentId, schoolId, admissionNumber: demo.admissionNumber, firstName: demo.studentName, lastName: "Student" },
    });
    await db.academicEnrollment.create({ data: { ...placement, studentId, startedById: administrator.id } });

    const assessment = await db.academicAssessmentScheme.create({ data: {
      schoolId, name: "Demo Assessment", publishedAt: now,
      definition: { components: [{ key: "classwork", name: "Classwork", maximum: 40 }, { key: "exam", name: "Exam", maximum: 60 }] },
    } });
    const grading = await db.academicGradingScheme.create({ data: {
      schoolId, name: "Demo Grading", publishedAt: now,
      definition: { passMark: 50, bands: [{ label: "A", minimum: 70 }, { label: "B", minimum: 50 }, { label: "F", minimum: 0 }] },
    } });
    await db.academicTermGrading.create({
      data: { schoolId, termId, assessmentSchemeId: assessment.id, gradingSchemeId: grading.id },
    });
  });
}
