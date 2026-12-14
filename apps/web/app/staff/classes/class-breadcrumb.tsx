import Link from "next/link";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "../../../components/ui/breadcrumb";
import type { ReportClass } from "./report-api";
import { resultHref } from "../result-navigation";

export function ClassBreadcrumb({ classroom, student, admin = true, termId }: { classroom: ReportClass; student?: string; admin?: boolean; termId?: string | undefined }) {
  return <Breadcrumb>
    <BreadcrumbList>
      <BreadcrumbItem><BreadcrumbLink asChild><Link prefetch={false} href={termId ? resultHref("/staff/results", termId, { queue: "reports" }) : admin ? "/staff/classes" : "/staff/reports"}>{termId ? "Student reports" : "Classes"}</Link></BreadcrumbLink></BreadcrumbItem>
      <BreadcrumbSeparator />
      <BreadcrumbItem>
        {student ? <BreadcrumbLink asChild><Link prefetch={false} href={resultHref(`/staff/classes/${classroom.id}`, termId)}>{classroom.name}</Link></BreadcrumbLink> :
          <BreadcrumbPage>{classroom.name}</BreadcrumbPage>}
      </BreadcrumbItem>
      {student && <>
        <BreadcrumbSeparator />
        <BreadcrumbItem><BreadcrumbPage>{student}</BreadcrumbPage></BreadcrumbItem>
      </>}
    </BreadcrumbList>
  </Breadcrumb>;
}
