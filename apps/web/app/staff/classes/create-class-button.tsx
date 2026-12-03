"use client";

import { useState } from "react";
import { CreateClassDialog, type ClassDialogData } from "./create-class-dialog";

export function CreateClassButton(data: ClassDialogData) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="class-create-tile" type="button" onClick={() => setOpen(true)}>
      <span className="class-plus" aria-hidden="true" />Create class
    </button>
    {open && <CreateClassDialog {...data} onClose={() => setOpen(false)} />}
  </>;
}
