import { randomBytes, randomUUID } from "node:crypto";

import type { RequestHandler } from "express";
import request from "supertest";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { managementDatabase } from "../../infrastructure/database/client.js";
import { disconnectDatabase } from "../../infrastructure/database/lifecycle.js";
import type { TenantTransaction } from "../../infrastructure/database/tenant-transaction.js";
import { csrfCookieName } from "../auth/csrf/csrf.constants.js";
import { csrfTokenService } from "../auth/csrf/csrf-token.js";
import { sessionCookieName } from "../auth/sessions/session.constants.js";
import { sessionService } from "../auth/sessions/session.service.js";
import type { IssuedSession } from "../auth/sessions/session.types.js";

const { testTransactions } = vi.hoisted(() => ({ testTransactions: new Map<string, TenantTransaction>() }));

vi.mock("../../infrastructure/database/tenant-transaction.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../infrastructure/database/tenant-transaction.js")>();
  return {
    ...actual,
    withTenantTransaction<T>(schoolId: string, operation: (transaction: TenantTransaction) => Promise<T>) {
      const transaction = testTransactions.get(schoolId);
      return transaction ? operation(transaction) : actual.withTenantTransaction(schoolId, operation);
    },
  };
});

const period = { name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-07-30" };
const firstTerm = { name: "First Term", startsOn: "2026-09-01", endsOn: "2026-12-15" };

async function temporarySchool() {
  return managementDatabase.school.create({ data: {
    name: "Academic Period School",
    slug: `calendar-${randomUUID()}`,
    status: "ACTIVE",
    timezone: "Africa/Lagos",
  } });
}

function calendarClient(
  school: { id: string; slug: string }, role: "SCHOOL_ADMIN" | "TEACHER" | "STUDENT" = "SCHOOL_ADMIN",
  userId: string = randomUUID(), issued?: IssuedSession,
) {
  const sessionId = issued?.context.sessionId ?? randomUUID();
  const authenticate: RequestHandler = (req, _res, next) => {
    req.auth = { schoolId: school.id, sessionId, userId, role,
      passwordAuthenticatedAt: new Date().toISOString(), mfaAuthenticatedAt: null, mfaMethod: null };
    next();
  };
  const client = request(createApp({ allowDevelopmentTenantHeader: true, ...(issued ? {} : { tenantAuthentication: authenticate }) }));
  const origin = env.TENANT_APP_ORIGIN_TEMPLATE.replace("{schoolSlug}", school.slug);
  const token = csrfTokenService.issue({ audience: origin, sessionId });
  const cookies = [`${csrfCookieName(env.NODE_ENV)}=${token}`];
  if (issued) cookies.push(`${sessionCookieName(env.NODE_ENV)}=${issued.token}`);
  return (method: "get" | "post" | "patch" | "put", path: string) => client[method](`/api/v1/academic${path}`)
    .set("x-school-slug", school.slug).set("origin", origin).set("sec-fetch-site", "same-origin")
    .set("cookie", cookies.join("; ")).set("x-csrf-token", token);
}

async function auditedCalendarClient(school: { id: string; slug: string }, transaction: TenantTransaction) {
  const now = new Date();
  const administrator = await transaction.user.create({ data: {
    schoolId: school.id, role: "SCHOOL_ADMIN", status: "ACTIVE", email: "audit-admin@example.test",
    normalizedEmail: "audit-admin@example.test", emailVerifiedAt: now, passwordHash: "academic-test-fixture",
  } });
  await transaction.passkeyCredential.create({ data: {
    schoolId: school.id, userId: administrator.id, name: "Test passkey",
    publicKey: randomBytes(32), credentialId: randomBytes(32),
  } });
  const issued = await sessionService.issue({
    schoolId: school.id, userId: administrator.id, role: "SCHOOL_ADMIN",
    passwordAuthenticatedAt: now, mfaAuthenticatedAt: now, mfaMethod: "PASSKEY",
  }, transaction);
  return { api: calendarClient(school, "SCHOOL_ADMIN", administrator.id, issued), administrator };
}

async function inTestSchool(operation: (school: { id: string; slug: string }, transaction: TenantTransaction) => Promise<void>) {
  const school = await temporarySchool();
  const { withTenantTransaction } = await vi.importActual<typeof import("../../infrastructure/database/tenant-transaction.js")>(
    "../../infrastructure/database/tenant-transaction.js",
  );
  const rollback = new Error("Rollback academic fixtures");
  try {
    await expect(withTenantTransaction(school.id, async (transaction) => {
      testTransactions.set(school.id, transaction);
      await operation(school, transaction);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    testTransactions.delete(school.id);
    await managementDatabase.school.delete({ where: { id: school.id } });
  }
}

afterAll(disconnectDatabase);

describe("academic periods", () => {
  it("allows a school admin to create a session and run a term through its lifecycle", async () => {
    const school = await temporarySchool();
    const { withTenantTransaction } = await vi.importActual<typeof import("../../infrastructure/database/tenant-transaction.js")>(
      "../../infrastructure/database/tenant-transaction.js",
    );
    const rollback = new Error("Rollback academic period fixtures");
    try {
      await expect(withTenantTransaction(school.id, async (transaction) => {
        testTransactions.set(school.id, transaction);
        const api = calendarClient(school);
        await api("post", "/sessions").send({ ...period, schoolId: randomUUID() }).expect(400);
        const session = await api("post", "/sessions").send(period).expect(201);
        const academicSessionId = session.body.data.id;
        await api("post", "/terms").send({ ...firstTerm, startsOn: "2026-08-01", academicSessionId }).expect(400);
        const term = await api("post", "/terms").send({ ...firstTerm, academicSessionId }).expect(201);
        const termId = term.body.data.id;
        expect(term.body.data).toMatchObject({ status: "DRAFT", startsOn: firstTerm.startsOn });
        await api("post", `/terms/${termId}/close`).send({}).expect(409);
        const teacher = calendarClient(school, "TEACHER");
        await teacher("get", "/terms/active").expect(200, { data: null });
        await api("post", `/terms/${termId}/activate`).send({}).expect(200);
        const active = await teacher("get", "/terms/active").expect(200);
        expect(active.body.data).toMatchObject({ id: termId, status: "ACTIVE", startsOn: firstTerm.startsOn });
        await api("patch", `/terms/${termId}`).send({ name: "New name" }).expect(409);
        await api("post", `/terms/${termId}/close`).send({}).expect(200);
        await teacher("get", "/terms/active").expect(200, { data: null });
        await api("post", `/terms/${termId}/activate`).send({}).expect(409);
        const history = await api("get", `/terms?academicSessionId=${academicSessionId}`).expect(200);
        expect(history.body.data).toMatchObject([{ id: termId, status: "CLOSED" }]);
        await api("patch", `/sessions/${academicSessionId}`).send({ startsOn: "2026-10-01" }).expect(409);
        const nextTerm = await api("post", "/terms").send({
          academicSessionId, name: "Second Term", startsOn: "2027-01-01", endsOn: "2027-03-31",
        }).expect(201);
        const lastTerm = await api("post", "/terms").send({
          academicSessionId, name: "Third Term", startsOn: "2027-04-01", endsOn: "2027-07-15",
        }).expect(201);
        await api("post", `/terms/${nextTerm.body.data.id}/activate`).send({}).expect(200);
        await api("post", `/terms/${lastTerm.body.data.id}/activate`).send({}).expect(409);
        throw rollback;
      })).rejects.toBe(rollback);
    } finally {
      testTransactions.delete(school.id);
      await managementDatabase.school.delete({ where: { id: school.id } });
    }
  });

  it("requires authentication and the school administrator role", async () => {
    const school = await temporarySchool();
    try {
      await request(createApp({ allowDevelopmentTenantHeader: true }))
        .get("/api/v1/academic/sessions").set("x-school-slug", school.slug).expect(401);
      await request(createApp({ allowDevelopmentTenantHeader: true }))
        .get("/api/v1/academic/terms/active").set("x-school-slug", school.slug).expect(401);
      await calendarClient(school, "TEACHER")("get", "/sessions").expect(403);
      await calendarClient(school, "STUDENT")("get", "/terms/active").expect(403);
    } finally {
      await managementDatabase.school.delete({ where: { id: school.id } });
    }
  });
});

async function gradingOfferingFixture(schoolId: string, transaction: TenantTransaction) {
  const session = await transaction.academicSession.create({ data: {
    schoolId, name: period.name, startsOn: new Date(period.startsOn), endsOn: new Date(period.endsOn),
  } });
  const term = await transaction.academicTerm.create({ data: {
    schoolId, academicSessionId: session.id, name: firstTerm.name,
    startsOn: new Date(firstTerm.startsOn), endsOn: new Date(firstTerm.endsOn),
  } });
  const classroom = await transaction.academicClass.create({ data: { schoolId, name: "JSS 1A" } });
  const subject = await transaction.academicSubject.create({ data: { schoolId, name: "Art" } });
  return transaction.academicSubjectOffering.create({ data: {
    schoolId, termId: term.id, classId: classroom.id, subjectId: subject.id,
  } });
}

describe("assessment and grading configuration", () => {
  const assessment = { name: "School assessment", components: [{ key: "exam", name: "Exam", maximum: 100 }] };
  const grading = {
    name: "School grading", passMark: 50, bands: [{ label: "A", minimum: 70 }, { label: "B", minimum: 50 }, { label: "F", minimum: 0 }],
  };
  const scores = [{ componentKey: "exam", score: 75 }];

  async function publish(api: ReturnType<typeof calendarClient>, kind: "assessment" | "grading", data: object) {
    const draft = await api("post", `/${kind}-schemes`).send(data).expect(201);
    const id: string = draft.body.data.id;
    await api("post", `/${kind}-schemes/${id}/publish`).send({}).expect(200);
    return id;
  }

  it("resolves each rule independently through class, subject, and offering overrides", async () => {
    await inTestSchool(async (school, transaction) => {
      const { termId, classId, subjectId } = await gradingOfferingFixture(school.id, transaction);
      const { api } = await auditedCalendarClient(school, transaction);
      const path = `/terms/${termId}/grading-configuration`;
      const preview = (submitted = scores) => api("post", `/terms/${termId}/grading-preview`).send({ classId, subjectId, scores: submitted });
      await preview().expect(409);
      await api("post", "/assessment-schemes").send({ name: "Invalid", components: [
        { key: "exam", name: "Exam", maximum: 90 },
      ] }).expect(400);
      const schoolGrading = await publish(api, "grading", grading);
      const draft = await api("post", "/assessment-schemes").send(assessment).expect(201);
      const schoolAssessment: string = draft.body.data.id;
      const defaults = { assessmentSchemeId: schoolAssessment, gradingSchemeId: schoolGrading };
      await api("put", path).send(defaults).expect(409);
      await api("put", `/assessment-schemes/${schoolAssessment}`).send({ ...assessment, name: "Published rules" }).expect(200);
      await api("post", `/assessment-schemes/${schoolAssessment}/publish`).send({}).expect(200);
      await api("put", `/assessment-schemes/${schoolAssessment}`).send(assessment).expect(409);
      await transaction.$executeRaw`SAVEPOINT published_scheme_immutability`;
      await expect(transaction.academicAssessmentScheme.update({
        where: { id: schoolAssessment }, data: { name: "Attempted database edit" },
      })).rejects.toThrow(/immutable/u);
      await transaction.$executeRaw`ROLLBACK TO SAVEPOINT published_scheme_immutability`;
      await api("put", path).send(defaults).expect(200);
      const initial = await preview().expect(200);
      expect(initial.body.data).toMatchObject({ rules: { assessment: { source: "SCHOOL" }, grading: { source: "SCHOOL" } }, result: { total: 75, grade: "A" } });

      const classGrading = await publish(api, "grading", { ...grading, name: "Class grading", bands: [
        { label: "A", minimum: 80 }, { label: "B", minimum: 50 }, { label: "F", minimum: 0 },
      ] });
      const subjectAssessment = await publish(api, "assessment", { ...assessment, name: "Art assessment" });
      await api("put", path).send({ classId, assessmentSchemeId: schoolAssessment, gradingSchemeId: classGrading }).expect(200);
      await api("put", path).send({ subjectId, assessmentSchemeId: subjectAssessment, gradingSchemeId: null }).expect(200);
      const mixed = await preview().expect(200);
      expect(mixed.body.data).toMatchObject({ rules: {
        assessment: { id: subjectAssessment, source: "SUBJECT" }, grading: { id: classGrading, source: "CLASS" },
      }, result: { total: 75, grade: "B" } });

      await api("put", path).send({ classId, subjectId, ...defaults }).expect(200);
      const effective = await api("get", `${path}/effective?classId=${classId}&subjectId=${subjectId}`).expect(200);
      expect(effective.body.data).toMatchObject({ assessment: { source: "CLASS_SUBJECT" }, grading: { source: "CLASS_SUBJECT" } });
      await api("put", path).send({ classId, subjectId, assessmentSchemeId: null, gradingSchemeId: null }).expect(200);
      expect((await preview([]).expect(200)).body.data.result).toMatchObject({ status: "INCOMPLETE", grade: null });
      await preview([{ componentKey: "unknown", score: 10 }]).expect(400);

      await api("post", `/terms/${termId}/activate`).send({}).expect(200);
      const newVersion = await publish(api, "assessment", { ...assessment, name: "Published rules" });
      expect(newVersion).not.toBe(schoolAssessment);
      await api("put", path).send({ ...defaults, assessmentSchemeId: newVersion }).expect(200);
      const prior = await api("get", `/assessment-schemes/${schoolAssessment}`).expect(200);
      expect(prior.body.data).toMatchObject({ name: "Published rules", components: assessment.components });
      await api("post", `/terms/${termId}/close`).send({}).expect(200);
      await api("put", path).send(defaults).expect(409);
      expect((await preview().expect(200)).body.data.result.grade).toBe("B");
      await calendarClient(school, "TEACHER")("get", "/grading-schemes").expect(403);
    });
  });

  it("uses each school's scheme and keeps the other school's scheme out of reads and writes", async () => {
    const otherSchool = await temporarySchool();
    try {
      await inTestSchool(async (school, transaction) => {
        const { api: firstApi } = await auditedCalendarClient(school, transaction);
        const first = await gradingOfferingFixture(school.id, transaction);
        const firstGrading = await publish(firstApi, "grading", grading);
        const firstAssessment = await publish(firstApi, "assessment", assessment);
        await firstApi("put", `/terms/${first.termId}/grading-configuration`)
          .send({ assessmentSchemeId: firstAssessment, gradingSchemeId: firstGrading }).expect(200);
        const firstResult = await firstApi("post", `/terms/${first.termId}/grading-preview`)
          .send({ classId: first.classId, subjectId: first.subjectId, scores }).expect(200);
        expect(firstResult.body.data.result.grade).toBe("A");

        // Use the same transaction so uncommitted records from both schools are visible to RLS.
        await transaction.$queryRaw`SELECT set_config('app.current_tenant_id', ${otherSchool.id}, true)`;
        testTransactions.set(otherSchool.id, transaction);
        const { api: secondApi } = await auditedCalendarClient(otherSchool, transaction);
        const second = await gradingOfferingFixture(otherSchool.id, transaction);
        const secondGrading = await publish(secondApi, "grading", { ...grading, bands: [
          { label: "A", minimum: 80 }, { label: "B", minimum: 0 },
        ] });
        const secondAssessment = await publish(secondApi, "assessment", assessment);
        const secondPath = `/terms/${second.termId}/grading-configuration`;
        await secondApi("get", `/grading-schemes/${firstGrading}`).expect(404);
        await secondApi("put", secondPath).send({ assessmentSchemeId: secondAssessment, gradingSchemeId: firstGrading }).expect(404);
        await secondApi("put", secondPath).send({ assessmentSchemeId: secondAssessment, gradingSchemeId: secondGrading }).expect(200);
        const result = await secondApi("post", `/terms/${second.termId}/grading-preview`)
          .send({ classId: second.classId, subjectId: second.subjectId, scores }).expect(200);
        expect(result.body.data.result.grade).toBe("B");
        expect(await transaction.academicGradingScheme.findMany({ select: { id: true } })).toEqual([{ id: secondGrading }]);
      });
    } finally {
      testTransactions.delete(otherSchool.id);
      await managementDatabase.school.delete({ where: { id: otherSchool.id } });
    }
  });
});

describe("class and subject catalogs", () => {
  it("archives classes and subjects while retaining their records", async () => {
    await inTestSchool(async (school, transaction) => {
      const { api } = await auditedCalendarClient(school, transaction);
      const classroom = await api("post", "/classes").send({ name: "JSS 1A" }).expect(201);
      const subject = await api("post", "/subjects").send({ name: "Mathematics" }).expect(201);
      for (const [kind, id] of [["classes", classroom.body.data.id], ["subjects", subject.body.data.id]]) {
        await api("patch", `/${kind}/${id}`).send({ name: "Revised label" }).expect(200);
        const archived = await api("post", `/${kind}/${id}/archive`).send({}).expect(200);
        expect(archived.body.data.archivedAt).toEqual(expect.any(String));
        await api("patch", `/${kind}/${id}`).send({ name: "New label" }).expect(409);
        const current = await api("get", `/${kind}`).expect(200);
        expect(current.body.data).toEqual([]);
        const history = await api("get", `/${kind}?includeArchived=true`).expect(200);
        expect(history.body.data).toEqual([archived.body.data]);
        const detail = await api("get", `/${kind}/${id}`).expect(200);
        expect(detail.body.data).toEqual(archived.body.data);
      }
    });
  });
});

describe("term staffing", () => {
  it("assigns an administrator to oversee a class and teach subjects, then preserves replacements", async () => {
    await inTestSchool(async (school, transaction) => {
      const now = new Date();
      const administrator = await transaction.user.create({ data: {
        schoolId: school.id, role: "SCHOOL_ADMIN", status: "ACTIVE", email: "admin@example.test",
        normalizedEmail: "admin@example.test", emailVerifiedAt: now, passwordHash: "academic-test-fixture",
      } });
      const teacher = await transaction.user.create({ data: {
        schoolId: school.id, role: "TEACHER", email: "teacher@example.test", normalizedEmail: "teacher@example.test",
      } });
      await transaction.passkeyCredential.create({ data: {
        schoolId: school.id, userId: administrator.id, name: "Test passkey",
        publicKey: randomBytes(32), credentialId: randomBytes(32),
      } });
      const issued = await sessionService.issue({
        schoolId: school.id, userId: administrator.id, role: "SCHOOL_ADMIN",
        passwordAuthenticatedAt: now, mfaAuthenticatedAt: now, mfaMethod: "PASSKEY",
      }, transaction);
      const api = calendarClient(school, "SCHOOL_ADMIN", administrator.id, issued);
      const session = await api("post", "/sessions").send(period).expect(201);
      const term = await api("post", "/terms").send({ ...firstTerm, academicSessionId: session.body.data.id }).expect(201);
      const termPath = `/terms/${term.body.data.id}`;
      const classroom = await api("post", "/classes").send({ name: "JSS 1A" }).expect(201);
      const classId = classroom.body.data.id;
      const subject = await api("post", "/subjects").send({ name: "English" }).expect(201);
      const firstStaff = await api("post", "/staff").send({ userId: administrator.id, displayName: "School administrator" }).expect(201);
      const secondStaff = await api("post", "/staff").send({ userId: teacher.id, displayName: "Teacher" }).expect(201);
      const classTeacher = await api("post", `${termPath}/class-teachers`).send({
        classId, staffId: firstStaff.body.data.id,
      }).expect(201);
      const offering = await api("post", `${termPath}/subject-offerings`).send({
        classId, staffId: firstStaff.body.data.id, subjectId: subject.body.data.id,
      }).expect(201);
      const subjectAssignmentId = offering.body.data.assignment.id;
      const student = await api("post", "/students").send({
        admissionNumber: "ST-001", firstName: "Jane", lastName: "Doe",
      }).expect(201);
      expect(student.body.data.userId).toBeNull();
      const enrollment = await api("post", `${termPath}/enrollments`).send({ classId, studentId: student.body.data.id }).expect(201);
      const offeringPath = `/result-entry${termPath}/offerings/${offering.body.data.id}`;
      const resultPath = `${offeringPath}/results/${enrollment.body.data.id}`;
      const scores = { revision: 0, scores: [{ componentKey: "exam", score: 20 }] };
      await api("put", resultPath).send(scores).expect(409);
      await api("post", `${termPath}/activate`).send({}).expect(200);
      await api("put", `/result-entry${termPath}/lifecycle`).send({
        teacherEntryClosesAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      }).expect(200);
      const unpaid = await api("put", resultPath).send(scores).expect(409);
      expect(unpaid.body.error.code).toBe("ACADEMIC_CREDIT_REQUIRED");
      const roster = await api("get", `${offeringPath}/roster`).expect(200);
      expect(roster.body.data).toMatchObject([{ enrollmentId: enrollment.body.data.id, creditCovered: false, result: null }]);
      const replacement = await api("post", `${termPath}/assignments/${subjectAssignmentId}/replace`).send({
        staffId: secondStaff.body.data.id,
      }).expect(200);
      await api("put", resultPath).send(scores).expect(403);
      await api("get", `${offeringPath}/roster`).expect(200);
      const history = await api("get", `${termPath}/assignments?classId=${classId}`).expect(200);
      expect(history.body.data).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: classTeacher.body.data.id, subjectOfferingId: null, endedAt: null }),
        expect.objectContaining({ id: subjectAssignmentId, endedAt: expect.any(String), endedById: administrator.id }),
        expect.objectContaining({ id: replacement.body.data.id, subjectOfferingId: offering.body.data.id,
          staffId: secondStaff.body.data.id, endedAt: null, startedById: administrator.id }),
      ]));
      const offerings = await api("get", `${termPath}/subject-offerings`).expect(200);
      expect(offerings.body.data).toEqual([expect.objectContaining({ id: offering.body.data.id })]);
      await api("post", `${termPath}/close`).send({}).expect(200);
      await api("post", `${termPath}/assignments/${replacement.body.data.id}/replace`).send({
        staffId: firstStaff.body.data.id,
      }).expect(409);
    });
  });
});

describe("student enrollment history", () => {
  it("keeps the old placement after a mid-term transfer and allows a login to be linked later", async () => {
    await inTestSchool(async (school, transaction) => {
      const { api, administrator } = await auditedCalendarClient(school, transaction);
      const account = await transaction.user.create({ data: {
        schoolId: school.id, role: "STUDENT", email: "student@example.test", normalizedEmail: "student@example.test",
        username: "student-1", normalizedUsername: "student-1",
      } });
      const session = await api("post", "/sessions").send(period).expect(201);
      const term = await api("post", "/terms").send({ ...firstTerm, academicSessionId: session.body.data.id }).expect(201);
      const termPath = `/terms/${term.body.data.id}`;
      const classA = (await api("post", "/classes").send({ name: "JSS 1A" }).expect(201)).body.data.id;
      const classB = (await api("post", "/classes").send({ name: "JSS 1B" }).expect(201)).body.data.id;
      const profile = await api("post", "/students").send({ admissionNumber: "ST-001", firstName: "Jane", lastName: "Doe" }).expect(201);
      const studentId = profile.body.data.id;
      await api("post", `${termPath}/activate`).send({}).expect(200);
      const initial = (await api("post", `${termPath}/enrollments`).send({ studentId, classId: classA }).expect(201)).body.data;
      const current = (await api("post", `${termPath}/enrollments/${initial.id}/transfer`).send({ classId: classB }).expect(200)).body.data;
      expect(current).toMatchObject({ classId: classB, studentId, startedById: administrator.id, endedAt: null });
      const prior = await api("get", `${termPath}/enrollments/${initial.id}`).expect(200);
      expect(prior.body.data).toMatchObject({ classId: classA, endedAt: current.startedAt, endedById: administrator.id });
      await api("post", `${termPath}/enrollments/${initial.id}/transfer`).send({ classId: classB }).expect(409);
      const history = await api("get", `${termPath}/enrollments?studentId=${studentId}`).expect(200);
      expect(history.body.meta.total).toBe(2);
      await api("patch", `/students/${studentId}`).send({ userId: administrator.id }).expect(409);
      const linked = await api("patch", `/students/${studentId}`).send({ userId: account.id }).expect(200);
      expect(linked.body.data).toMatchObject({ id: studentId, userId: account.id });
      await transaction.$executeRaw`SAVEPOINT duplicate_student_placement`;
      await api("post", `${termPath}/enrollments`).send({ studentId, classId: classA }).expect(409);
      await transaction.$executeRaw`ROLLBACK TO SAVEPOINT duplicate_student_placement`;
      await api("post", `${termPath}/close`).send({}).expect(200);
      await api("post", `${termPath}/enrollments/${current.id}/transfer`).send({ classId: classA }).expect(409);
    });
  });

  it("allows overlapping catalog names and admission numbers while isolating API and unfiltered reads", async () => {
    const otherSchool = await temporarySchool();
    try {
      await inTestSchool(async (school, transaction) => {
        const api = calendarClient(school);
        const classroom = await api("post", "/classes").send({ name: "JSS 1A" }).expect(201);
        const studentData = { admissionNumber: "ST-001", firstName: "Jane", lastName: "Doe" };
        const student = await api("post", "/students").send(studentData).expect(201);

        // Both schools' fixtures are visible to the transaction, apart from RLS filtering.
        await transaction.$queryRaw`SELECT set_config('app.current_tenant_id', ${otherSchool.id}, true)`;
        testTransactions.set(otherSchool.id, transaction);
        const otherApi = calendarClient(otherSchool);
        const ownClass = await otherApi("post", "/classes").send({ name: "JSS 1A" }).expect(201);
        const ownStudent = await otherApi("post", "/students").send(studentData).expect(201);
        await otherApi("get", `/students/${student.body.data.id}`).expect(404);
        await otherApi("get", `/classes/${classroom.body.data.id}`).expect(404);
        expect(await transaction.academicClass.findMany({ select: { id: true } })).toEqual([{ id: ownClass.body.data.id }]);
        expect(await transaction.academicStudent.findMany({ select: { id: true } })).toEqual([{ id: ownStudent.body.data.id }]);
        await transaction.$queryRaw`SELECT set_config('app.current_tenant_id', '', true)`;
        expect(await transaction.academicStudent.count()).toBe(0);
      });
    } finally {
      testTransactions.delete(otherSchool.id);
      await managementDatabase.school.delete({ where: { id: otherSchool.id } });
    }
  });
});
