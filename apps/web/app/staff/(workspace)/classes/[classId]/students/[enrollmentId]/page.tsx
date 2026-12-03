import { ClassStudentResults } from "../../../../../classes/class-student-results";

export default async function ClassStudentPage({ params }: { params: Promise<{ classId: string; enrollmentId: string }> }) {
  const { classId, enrollmentId } = await params;
  return <ClassStudentResults classId={classId} enrollmentId={enrollmentId} />;
}
