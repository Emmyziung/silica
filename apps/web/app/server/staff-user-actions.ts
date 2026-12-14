"use server";

import { revalidatePath } from "next/cache";
import type { StaffAccountAction } from "../staff/(workspace)/setup/staff-user-data";
import { authorized, field, invalid, uuid } from "./action-support";

export async function manageStaffAccount(action: StaffAccountAction) {
  return authorized("staff", "admin", async (api) => {
    if (action.kind === "invite") {
      const email = field(action.email, 320, "Email").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) invalid("Enter a valid email address.");
      if (action.role === "TEACHER") {
        await api.write("academic/staff/invite", "POST", { email, displayName: field(action.displayName, 100, "Display name").trim() });
      } else {
        if (action.role !== "SCHOOL_ADMIN") invalid("Choose a school staff role.");
        await api.write("users", "POST", { email, role: action.role });
      }
    } else {
      const path = "users/" + uuid(action.userId);
      if (action.kind === "role") {
        if (action.role !== "SCHOOL_ADMIN" && action.role !== "TEACHER") invalid("Choose a school staff role.");
        const displayName = action.role === "TEACHER" && action.displayName ? field(action.displayName, 100, "Display name").trim() : undefined;
        await api.write(path + "/role", "PATCH", { role: action.role, ...(displayName ? { displayName } : {}) });
      } else if (action.kind === "resend") {
        await api.write(path + "/resend-activation", "POST", {});
      } else {
        if (action.kind !== "suspend") invalid("Choose a staff account action.");
        await api.write(path + "/suspend", "POST", {});
      }
    }
    revalidatePath("/staff", "layout");
  });
}
