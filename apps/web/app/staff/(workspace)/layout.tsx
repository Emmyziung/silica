import type { ReactNode } from "react";
import { StaffWorkspace } from "../staff-workspace";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <StaffWorkspace>{children}</StaffWorkspace>;
}
