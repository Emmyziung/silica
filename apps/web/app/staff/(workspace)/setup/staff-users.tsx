import { list } from "../../../server/express";
import { pageData } from "../../../server/session";
import { PageControls } from "../../staff-ui";
import { StaffUserControls } from "./staff-user-controls";
import { roleName, statusName, type StaffRole, type StaffStatus, type StaffUser } from "./staff-user-data";
import styles from "./staff-users.module.css";

export type StaffUsersSearch = { usersRole?: string | string[]; usersStatus?: string | string[]; usersPage?: string | string[] };

export async function StaffUsers({ search, currentUserId, timezone }: {
  search: StaffUsersSearch;
  currentUserId: string;
  timezone: string;
}) {
  const role = typeof search.usersRole === "string" && Object.hasOwn(roleName, search.usersRole) ? search.usersRole as StaffRole : "";
  const status = typeof search.usersStatus === "string" && Object.hasOwn(statusName, search.usersStatus) ? search.usersStatus as StaffStatus : "";
  const candidate = Number(search.usersPage);
  const page = Number.isSafeInteger(candidate) && candidate > 0 && candidate <= 1_000_000 ? candidate : 1;
  const query = new URLSearchParams();
  if (role) query.set("role", role);
  if (status) query.set("status", status);
  const path = query.size ? "users?" + query : "users";
  const data = await pageData("staff", async () => {
    const result = await list<StaffUser>(path, page, 15);
    const last = Math.max(1, Math.ceil(result.meta.total / result.meta.pageSize));
    return page <= last ? result : list<StaffUser>(path, last, 15);
  });

  return <section className={`staff-panel staff-stack ${styles.users}`} id="school-users" aria-labelledby="school-users-title">
    <h2 id="school-users-title">Users</h2>
    <form action="/staff/setup#school-users" method="get" className="staff-inline-form">
      <label>Role<select name="usersRole" defaultValue={role}>
        <option value="">All staff roles</option>
        {Object.entries(roleName).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
      <label>Status<select name="usersStatus" defaultValue={status}>
        <option value="">All statuses</option>
        {Object.entries(statusName).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
      <button className="staff-button staff-button-secondary">Filter accounts</button>
    </form>
    <StaffUserControls users={data.data} currentUserId={currentUserId} timezone={timezone} />
    <PageControls {...data.meta} pageHref={(next) => {
      const params = new URLSearchParams({ usersPage: String(next) });
      if (role) params.set("usersRole", role);
      if (status) params.set("usersStatus", status);
      return "/staff/setup?" + params + "#school-users";
    }} />
  </section>;
}
