import { ClassStudentResults } from "../../../../../classes/class-student-results";

export default async function ClassStudentPage({ params, searchParams }: {
  params: Promise<{ classId: string; enrollmentId: string }>; searchParams: Promise<{ term?: string }>;
}) {
  const [{ classId, enrollmentId }, { term }] = await Promise.all([params, searchParams]);
  return <ClassStudentResults classId={classId} enrollmentId={enrollmentId} selectedTerm={term} />;
}
