import type { Classroom, ClassSubject } from "../staff-api";

export type SubjectChoice = Pick<ClassSubject, "subjectId" | "optional">;

export function subjectsForClass(offerings: ClassSubject[], classId: string): SubjectChoice[] {
  return offerings.filter((offering) => offering.classId === classId).map(({ subjectId, optional }) => ({ subjectId, optional }));
}

export function subjectTemplates(classes: Classroom[], offerings: ClassSubject[], excludedClassId?: string) {
  const seen = new Set<string>();
  return classes.flatMap(({ id, name }) => {
    if (id === excludedClassId) return [];
    const subjects = subjectsForClass(offerings, id);
    if (!subjects.length) return [];
    const key = subjects.map(({ subjectId }) => subjectId).sort().join(",");
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id, name, subjects }];
  });
}
