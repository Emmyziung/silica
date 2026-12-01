import { ConflictError } from "../../../shared/errors/http-errors.js";
import { auditAcademicAction } from "../academic-audit.js";
import { requireSubjectTeacher, withResultMutation, type ResultActor, type ResultTarget } from "./academic-result-context.js";

export function setElectiveParticipation(actor: ResultActor, target: ResultTarget, included: boolean) {
  return withResultMutation(actor, target, async (context) => {
    const { db, term, offering, enrollment, current, correction } = context;
    if (actor.role !== "SCHOOL_ADMIN") await requireSubjectTeacher(actor, context);
    if (!offering.optional || term.status !== "ACTIVE" || enrollment.endedAt) {
      throw new ConflictError({ message: "Participation can only change for an optional subject and a current enrollment in an active term." });
    }
    const key = { schoolId: actor.schoolId, offeringId: offering.id, enrollmentId: enrollment.id };
    let changed;
    if (included) {
      changed = await db.academicOfferingExclusion.deleteMany({ where: key });
    } else {
      if (current || correction) throw new ConflictError({ message: "A student with a recorded result or correction must stay on the roster." });
      changed = await db.academicOfferingExclusion.createMany({
        data: { ...key, termId: term.id, classId: offering.classId, studentId: enrollment.studentId }, skipDuplicates: true,
      });
    }
    if (changed.count) await auditAcademicAction(db, actor, "academic.elective_participation_changed", "ENROLLMENT", enrollment.id,
      { offeringId: offering.id, included });
    return { included };
  }, true);
}
