"use client";

import { StaffClasses } from "../classes/staff-classes";
import { StaffResults } from "../staff-results";
import { useStaff } from "../staff-workspace";

export default function StaffHome() {
  return useStaff().identity.role === "SCHOOL_ADMIN" ? <StaffClasses /> : <StaffResults />;
}
