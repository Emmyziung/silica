import { afterAll, describe, expect, it } from "vitest";
import { disconnectDatabase } from "../../../infrastructure/database/lifecycle.js";
import { createLifecycleFixture } from "../results/academic-result-workflow.fixture.js";

describe.skipIf(process.env.SILICA_DISPOSABLE_TEST_DB !== "1")("bulk class subjects", () => {
  afterAll(disconnectDatabase);

  it("adds subjects to selected classes, preserves existing settings, and rejects a stale preview", async () => {
    const { admin, classTeacher, outsider, termPath, first, late } = await createLifecycleFixture();
    const math = (await admin("post", "/subjects").send({ name: "Maths" }).expect(201)).body.data.id as string;
    const path = termPath + "/bulk-class-subjects";
    const selection = { classIds: [first.classId, late.classId],
      subjects: [{ subjectId: first.subjectId, optional: true }, { subjectId: math, optional: false }] };
    await classTeacher("post", path + "/preview").send(selection).expect(403);
    await outsider("post", path + "/preview").send(selection).expect(404);
    await admin("post", path + "/preview", false).send(selection).expect(403);
    const { body: { data } } = await admin("post", path + "/preview").send(selection).expect(200);
    expect(data.rows).toHaveLength(2);
    expect(data.rows[0].subjects).toMatchObject([{ subjectId: first.subjectId, action: "CONFLICT" }, { subjectId: math, action: "ADD" }]);

    await admin("put", termPath + "/classes/" + first.classId + "/subjects").send({
      subjects: [{ subjectId: first.subjectId, optional: false }, { subjectId: math, optional: false }],
    }).expect(200);
    await admin("post", path).send({ ...selection, preview: data.preview }).expect(409);
    const { body: { data: refreshed } } = await admin("post", path + "/preview").send(selection).expect(200);
    await admin("post", path).send({ ...selection, preview: refreshed.preview }).expect(200, { data: { added: 1 } });
    expect((await admin("get", termPath + "/subject-offerings?classId=" + late.classId).expect(200)).body.data)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ subjectId: first.subjectId, optional: false }),
        expect.objectContaining({ subjectId: math, optional: false }),
      ]));
    expect((await admin("get", "/audit-events?action=academic.class_subjects_added_in_bulk").expect(200)).body.meta.total).toBe(1);
  }, 45_000);
});
