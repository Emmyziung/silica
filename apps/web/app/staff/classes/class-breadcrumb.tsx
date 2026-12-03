import Link from "next/link";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "../../../components/ui/breadcrumb";
import type { ReportClass } from "./report-api";

export function ClassBreadcrumb({ classroom, student, admin = true }: { classroom: ReportClass; student?: string; admin?: boolean }) {
  return <Breadcrumb>
    <BreadcrumbList>
      <BreadcrumbItem><BreadcrumbLink asChild><Link prefetch={false} href={admin ? "/staff/classes" : "/staff/reports"}>Classes</Link></BreadcrumbLink></BreadcrumbItem>
      <BreadcrumbSeparator />
      <BreadcrumbItem>
        {student ? <BreadcrumbLink asChild><Link prefetch={false} href={`/staff/classes/${classroom.id}`}>{classroom.name}</Link></BreadcrumbLink> :
          <BreadcrumbPage>{classroom.name}</BreadcrumbPage>}
      </BreadcrumbItem>
      {student && <>
        <BreadcrumbSeparator />
        <BreadcrumbItem><BreadcrumbPage>{student}</BreadcrumbPage></BreadcrumbItem>
      </>}
    </BreadcrumbList>
  </Breadcrumb>;
}
