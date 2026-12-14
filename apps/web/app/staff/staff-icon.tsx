const paths = {
  setup: "M12 3 4 7v10l8 4 8-4V7l-8-4z M4 7l8 4 8-4 M12 11v10 M8 9l8-4",
  classes: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  results: "M4 4v16h16 M9 15v-4 M14 15V7 M19 15v-6",
  teachers: "m2 10 10-5 10 5-10 5-10-5z M6 12v5c4 3 8 3 12 0v-5 M22 10v6",
  students: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  credits: "M3 6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v2 M3 6v12a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-2 M3 6a2 2 0 0 0 2 2h15a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a4 4 0 0 1 0-8 M17 12h.01",
  book: "M12 6v14 M3 4h5a4 4 0 0 1 4 2 4 4 0 0 1 4-2h5v14h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z",
  open: "M6 18 18 6 M8 6h10v10",
} as const;

export function StaffIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
