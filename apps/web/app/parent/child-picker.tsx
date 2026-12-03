"use client";

import { useRouter } from "next/navigation";

export function ChildPicker({ student, children }: { student: string; children: { id: string; name: string }[] }) {
  const router = useRouter();
  return <label>Child<select value={student} onChange={(event) => router.replace("/parent?student=" + encodeURIComponent(event.target.value))}>
    {children.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
  </select></label>;
}
