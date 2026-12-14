"use client";

import { useRouter } from "next/navigation";

export function TeacherClassPicker({ active, page, base, classes, termId }: {
  active: string; page: number; base: "/staff" | "/staff/results"; classes: { id: string; name: string }[]; termId: string;
}) {
  const router = useRouter();
  return <label className="staff-form-top">Class<select value={active} onChange={(event) => {
    const query = new URLSearchParams({ term: termId, view: "subjects", contactClass: event.target.value, ...(page > 1 ? { page: String(page) } : {}) });
    router.replace(base + "?" + query, { scroll: false });
  }}>
    {classes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}
