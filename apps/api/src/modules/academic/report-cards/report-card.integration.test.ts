import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { withTenantTransaction } from "../../../infrastructure/database/tenant-transaction.js";
import { client, createLifecycleFixture, issueSession, reportPath, reviewReport } from "../results/academic-result-workflow.fixture.js";
import { defaultCardSettings } from "./report-card.schema.js";

const exam = (score: number) => [{ componentKey: "exam", score }];

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("issued academic report cards", () => {
  afterAll(disconnectDatabase);

  it("issues published snapshots once, freezes ranked classes and batches, and enforces staff and guardian scope", async () => {
    const { school, outsiderSchool, admin, teacher, classTeacher, outsider, platform, termId, termPath,
      entry, first, late, academicSessionId, nextYear } = await createLifecycleFixture();
    const settings = "/report-cards/settings";
    const classroom = `/report-cards/terms/${termId}/classes/${first.classId}`;
    const student = classroom + "/students/" + first.enrollmentId;
    const guardianSession = await issueSession({ schoolId: school.id, role: "GUARDIAN", email: "cards-parent@example.test" });
    const guardian = client(guardianSession.issued, school.slug, "guardian");
    const parentCards = "/students/" + first.studentId + "/report-cards";
    const parentResults = "/students/" + first.studentId + "/published";
    await withTenantTransaction(school.id, (db) => db.academicGuardianLink.create({
      data: { schoolId: school.id, studentId: first.studentId, guardianUserId: guardianSession.userId },
    }));

    const elective = (await admin("post", "/subjects").send({ name: "Music" }).expect(201)).body.data.id;
    const offerings = await admin("put", `${termPath}/classes/${first.classId}/subjects`).send({ subjects: [
      { subjectId: first.subjectId, optional: false }, { subjectId: elective, optional: true },
    ] }).expect(200);
    const music = offerings.body.data.find(({ subjectId }: { subjectId: string }) => subjectId === elective).id;
    await admin("put", `${entry}/offerings/${music}/roster/${first.enrollmentId}/participation`).send({ included: false }).expect(200);

    expect((await admin("get", student).expect(200)).body.data.candidate)
      .toMatchObject({ snapshot: null, missingSubjects: ["English"] });
    expect((await guardian("get", parentCards).expect(200)).body.data).toEqual([]);
    await classTeacher("get", student).expect(404);
    await teacher("get", classroom).expect(403);
    await outsider("get", classroom).expect(404);
    await admin("post", student + "/issue", false).send({ preview: "0".repeat(64) }).expect(403);
    await admin("post", student + "/issue").send({ preview: "0".repeat(64) }).expect(409);
    await classTeacher("put", settings).send(defaultCardSettings).expect(403);

    await admin("put", entry + "/lifecycle").send({ teacherEntryClosesAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(200);
    await teacher("put", first.path).send({ revision: 0, scores: exam(72) }).expect(201);
    await teacher("post", first.path + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    await reviewReport(admin, reportPath(entry, first), "approve");
    expect((await admin("get", student).expect(200)).body.data.candidate.snapshot).toBeNull();
    const resultsExport = classroom + "/exports/results?format=csv";
    expect((await admin("get", resultsExport).expect(200)).body.data.rows).toEqual([]);
    await classTeacher("get", classroom + "/exports/roster?format=xlsx").expect(403);
    await outsider("get", resultsExport).expect(404);
    await admin("post", "/terms").send({
      name: "Next term", academicSessionId, startsOn: `${nextYear}-01-10`, endsOn: `${nextYear}-04-05`,
    }).expect(201);
    await withTenantTransaction(school.id, (db) => db.academicTerm.update({
      where: { id: termId }, data: { teacherEntryClosesAt: new Date(0) },
    }));
    await admin("post", first.path + "/publish").send({ revision: 3 }).expect(200);
    expect((await guardian("get", parentResults + "?term=" + termId).expect("Cache-Control", "private, no-store").expect(200)).body.data)
      .toMatchObject({ selected: termId, terms: [{ id: termId, session: { name: "Lifecycle session" } }],
        placements: [{ id: first.enrollmentId, reportCards: [], results: [
          { subject: "English", versions: [{ version: 1, total: 72, components: [{ name: "Exam", score: 72, maximum: 100 }] }] },
        ] }] });
    await guardian("get", `/students/${late.studentId}/published`).expect(404);
    await guardian("get", parentResults + "?term=" + randomUUID()).expect(404);
    expect((await admin("get", resultsExport).expect(200)).body.data.rows).toMatchObject([[
      "JSS 1A", "Fixture", "", "Student", "JSS 1A", "Lifecycle session", "First Term", "English",
      "Exam 72/100", 72, "Pass", 1, expect.any(String),
    ]]);

    const originalPreview = (await admin("get", student).expect(200)).body.data.candidate.preview;
    await admin("put", student + "/comments").send({ teacher: "Good work", principal: "Keep reading" }).expect(200);
    const stale = await admin("post", student + "/issue").send({ preview: originalPreview }).expect(409);
    expect(stale.body.error.code).toBe("REPORT_CARD_PREVIEW_CHANGED");
    const { preview } = (await admin("get", student).expect(200)).body.data.candidate;
    const firstIssues = await Promise.all([
      admin("post", student + "/issue").send({ preview }).expect(200),
      admin("post", student + "/issue").send({ preview }).expect(200),
    ]);
    expect(firstIssues.map(({ body }) => body.data.issued).sort()).toEqual([0, 1]);
    expect((await classTeacher("get", reportPath(entry, first)).expect(200)).body.data.hasIssuedCard).toBe(true);

    const { body: { data: version1 } } = await admin("get", student + "/versions/1").expect(200);
    expect(version1.snapshot).toMatchObject({
      subjects: [{ name: "English", totalHundredths: 7200, version: 1, components: [{ name: "Exam", maximum: 100, score: 72 }] }],
      averageHundredths: 7200, position: null, comments: { teacher: "Good work" },
    });
    await classTeacher("get", student + "/versions/1").expect(200);
    expect((await classTeacher("get", student + "/versions/1?download=pdf").expect(200)).body.data).toEqual(version1);
    await teacher("get", student + "/versions/1").expect(403);
    await outsider("get", student + "/versions/1").expect(404);
    await guardian("get", `/students/${late.studentId}/report-cards`).expect(404);
    await guardian("get", parentCards + "/" + late.enrollmentId).expect(404);
    expect((await guardian("get", parentCards + "/" + first.enrollmentId).expect(200)).body.data).toEqual(version1);
    expect((await guardian("get", parentCards + "/" + first.enrollmentId + "?download=pdf&version=1").expect(200)).body.data).toEqual(version1);
    expect(await withTenantTransaction(outsiderSchool.id, (db) => db.academicReportCard.count())).toBe(0);
    await expect(withTenantTransaction(school.id, (db) => db.academicReportCard.updateMany({ data: { snapshot: {} } }))).rejects.toThrow();

    const secondId = (await admin("post", "/students").send({ firstName: "Ada", lastName: "Student", admissionNumber: "002" }).expect(201)).body.data.id;
    const secondEnrollment = (await admin("post", termPath + "/enrollments").send({ studentId: secondId, classId: first.classId }).expect(201)).body.data.id;
    await withTenantTransaction(school.id, (db) => db.academicGuardianLink.create({
      data: { schoolId: school.id, studentId: secondId, guardianUserId: guardianSession.userId },
    }));
    const second = { enrollmentId: secondEnrollment, classId: first.classId };
    const secondPath = first.offeringPath + "/results/" + secondEnrollment;
    const samplePng = await sharp({ create: { width: 48, height: 36, channels: 3, background: "#315852" } }).png().toBuffer();
    await admin("put", settings + "/logo").set("content-type", "image/jpeg").send(samplePng).expect(400);
    await admin("put", settings + "/logo").set("content-type", "image/png").send(Buffer.from("not an image")).expect(400);
    await admin("put", settings + "/logo").set("content-type", "image/svg+xml").send("<svg></svg>").expect(415);
    await admin("put", settings + "/logo").set("content-type", "image/png").send(Buffer.alloc(512 * 1024 + 1)).expect(413);
    await classTeacher("put", settings + "/logo").set("content-type", "image/png").send(samplePng).expect(403);
    const uploaded = await admin("put", settings + "/logo").set("content-type", "image/png").send(samplePng).expect(200);
    const { logoId } = uploaded.body.data;
    expect((await admin("put", settings + "/logo").set("content-type", "image/png").send(samplePng).expect(200)).body.data.logoId).toBe(logoId);
    await outsider("get", "/report-cards/logos/" + logoId).expect(404);
    await admin("put", `${entry}/offerings/${music}/roster/${secondEnrollment}/participation`).send({ included: false }).expect(200);
    await platform("post", `/schools/${school.id}${termPath}/credit-grants`).send({ paymentReference: randomUUID(), quantity: 1 }).expect(201);
    await admin("put", termPath + "/credits/students/" + secondId).send({}).expect(200);
    await admin("put", settings).send({ ...defaultCardSettings, showPosition: true, address: "New address" }).expect(200);
    const blocked = (await admin("get", classroom).expect(200)).body.data;
    expect(blocked.cohortReady).toBe(false);
    await admin("post", classroom + "/issue").send({ preview: blocked.batchPreview }).expect(409);

    await admin("post", secondPath + "/request-correction").send({ revision: 0, reason: "Enter a missing score" }).expect(200);
    await teacher("put", secondPath).send({ revision: 0, scores: exam(72) }).expect(201);
    await teacher("post", secondPath + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, second), "send");
    await reviewReport(admin, reportPath(entry, second), "approve");
    await admin("post", secondPath + "/publish").send({ revision: 3 }).expect(200);
    const ranked = (await admin("get", classroom).expect(200)).body.data;
    expect((await admin("post", classroom + "/issue").send({ preview: ranked.batchPreview }).expect(200)).body.data.issued).toBe(2);
    const rankedNotices = await withTenantTransaction(school.id, (db) => db.academicReportCardNotification.findMany({
      where: { recipientUserId: guardianSession.userId }, select: { enrollmentId: true, cardVersion: true },
    }));
    expect(rankedNotices).toHaveLength(3);
    expect(rankedNotices).toEqual(expect.arrayContaining([
      { enrollmentId: first.enrollmentId, cardVersion: 2 }, { enrollmentId: secondEnrollment, cardVersion: 1 },
    ]));
    const batchId = (await classTeacher("post", classroom + "/batches").send({}).expect(200)).body.data.id;
    const batchPath = "/report-cards/batches/" + batchId;
    const priorBatch = (await admin("get", batchPath).expect(200)).body.data;
    expect(priorBatch.cards.map(({ snapshot }: typeof version1) => snapshot.position)).toEqual([{ rank: 1, size: 2 }, { rank: 1, size: 2 }]);
    expect(priorBatch.cards.map(({ snapshot }: typeof version1) => snapshot.school.logoId)).toEqual([logoId, logoId]);
    const brandedParent = await guardian("get", parentCards + "/" + first.enrollmentId).expect(200);
    expect(brandedParent.body.data.logo).toMatch(/^data:image\/png;base64,/u);
    await admin("delete", settings + "/logo").expect(200);
    expect((await guardian("get", parentCards + "/" + first.enrollmentId).expect(200)).body.data.logo).toBe(brandedParent.body.data.logo);
    const roster = await admin("get", classroom + "/exports/roster?format=xlsx").expect(200);
    expect(roster.body.data.rows[0][0]).toBe("002");
    expect(roster.body.data.columns).not.toContain("Parent email");
    await outsider("get", batchPath).expect(404);
    await teacher("get", batchPath).expect(403);

    await admin("post", first.path + "/request-correction").send({ revision: 4, reason: "Correct the official score" }).expect(200);
    await teacher("put", first.path).send({ revision: 5, scores: exam(88) }).expect(200);
    expect((await admin("get", student).expect(200)).body.data.candidate.snapshot.averageHundredths).toBe(7200);
    expect((await guardian("get", parentCards + "/" + first.enrollmentId).expect(200)).body.data.version).toBe(2);
    await teacher("post", first.path + "/submit").send({ revision: 6 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    await reviewReport(admin, reportPath(entry, first), "approve");
    await admin("post", first.path + "/publish").send({ revision: 8 }).expect(200);
    expect((await guardian("get", parentResults).expect(200)).body.data.placements[0]).toMatchObject({
      marksUpdated: true, results: [{ versions: [{ version: 2, total: 88 }, { version: 1, total: 72 }] }],
    });
    const corrected = (await admin("get", classroom).expect(200)).body.data;
    expect((await admin("post", classroom + "/issue").send({ preview: corrected.batchPreview }).expect(200)).body.data.issued).toBe(2);
    expect((await guardian("get", parentCards + "/" + first.enrollmentId).expect(200)).body.data)
      .toMatchObject({ version: 3, snapshot: { averageHundredths: 8800, position: { rank: 1, size: 2 } } });
    await guardian("get", parentCards + "/" + first.enrollmentId + "?download=pdf&version=2").expect(409);
    expect((await admin("get", batchPath + "?download=pdf").expect(200)).body.data).toEqual(priorBatch);
    const pdfAudit = await admin("get", "/audit-events?action=academic.report_card_pdf_requested").expect(200);
    expect(pdfAudit.body.meta.total).toBe(3);
    expect((await guardian("get", parentCards + "/" + first.enrollmentId + "/versions/1?download=pdf").expect(200)).body.data)
      .toEqual(version1);
    await guardian("get", parentCards + "/" + late.enrollmentId + "/versions/1?download=pdf").expect(404);
    expect((await guardian("get", parentResults).expect(200)).body.data.placements[0]).toMatchObject({
      marksUpdated: false, reportCards: [{ version: 3 }, { version: 2 }, { version: 1 }],
    });
    expect((await admin("get", batchPath).expect(200)).body.data).toEqual(priorBatch);
    expect((await admin("get", student + "/versions/1").expect(200)).body.data).toEqual(version1);

    const formerCard = classroom + "/students/" + secondEnrollment;
    const beforeTransfer = (await admin("get", formerCard + "/versions/2").expect(200)).body.data;
    await admin("post", `${termPath}/enrollments/${secondEnrollment}/transfer`).send({ classId: late.classId }).expect(200);
    const newSubjectId = (await admin("post", "/subjects").send({ name: "Civic Education" }).expect(201)).body.data.id;
    const changedOfferings = await admin("put", `${termPath}/classes/${first.classId}/subjects`).send({ subjects: [
      { subjectId: first.subjectId, optional: false }, { subjectId: elective, optional: true }, { subjectId: newSubjectId, optional: false },
    ] }).expect(200);
    const newOffering = changedOfferings.body.data.find(({ subjectId }: { subjectId: string }) => subjectId === newSubjectId).id;
    await admin("put", `${termPath}/teacher-subjects`).send({
      staffId: first.staffId, classes: [{ classId: first.classId, subjectIds: [newSubjectId] }],
    }).expect(200);
    const newResultPath = `${entry}/offerings/${newOffering}/results`;
    await admin("post", `${newResultPath}/${secondEnrollment}/request-correction`).send({ revision: 0, reason: "New subject" }).expect(409);
    const pending = (await admin("get", classroom).expect(200)).body.data;
    expect(pending).toMatchObject({ cohortReady: false, rows: expect.arrayContaining([
      expect.objectContaining({ enrollmentId: first.enrollmentId, ready: false, missingSubjects: ["Civic Education"] }),
      expect.objectContaining({ enrollmentId: secondEnrollment, ready: true, missingSubjects: [] }),
    ]) });

    const activeResult = `${newResultPath}/${first.enrollmentId}`;
    await admin("post", activeResult + "/request-correction").send({ revision: 0, reason: "New subject" }).expect(200);
    await teacher("put", activeResult).send({ revision: 0, scores: exam(40) }).expect(201);
    await teacher("post", activeResult + "/submit").send({ revision: 1 }).expect(200);
    await reviewReport(classTeacher, reportPath(entry, first), "send");
    await reviewReport(admin, reportPath(entry, first), "approve");
    await admin("post", activeResult + "/publish").send({ revision: 3 }).expect(200);
    const afterTransfer = (await admin("get", classroom).expect(200)).body.data;
    expect(afterTransfer.cohortReady).toBe(true);
    expect((await admin("post", classroom + "/issue").send({ preview: afterTransfer.batchPreview }).expect(200)).body.data.issued).toBe(2);
    expect((await admin("get", student + "/versions/4").expect(200)).body.data.snapshot).toMatchObject({
      subjects: [{ name: "Civic Education" }, { name: "English" }], averageHundredths: 6400, position: { rank: 2, size: 2 },
    });
    expect((await admin("get", formerCard + "/versions/3").expect(200)).body.data.snapshot).toMatchObject({
      subjects: [{ name: "English", version: 1 }], averageHundredths: 7200, position: { rank: 1, size: 2 },
    });
    expect((await admin("get", formerCard + "/versions/2").expect(200)).body.data).toEqual(beforeTransfer);
    await withTenantTransaction(school.id, (db) => db.academicGuardianLink.deleteMany({ where: { studentId: first.studentId } }));
    await guardian("get", parentCards + "/" + first.enrollmentId).expect(404);
  }, 45_000);
});
