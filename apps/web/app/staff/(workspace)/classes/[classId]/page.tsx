import { StaffClassDetail } from "../../../classes/staff-class-detail";

export default async function StaffClassPage({ params }: { params: Promise<{ classId: string }> }) {
  const { classId } = await params;
  return <StaffClassDetail classId={classId} />;
}
