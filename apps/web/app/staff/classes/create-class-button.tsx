"use client";

import Image from "next/image";
import { useState } from "react";
import classroomPhoto from "../../assets/empty-classroom-create.png";
import { CreateClassDialog, type ClassDialogData } from "./create-class-dialog";

export function CreateClassButton(data: ClassDialogData) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="class-create-tile" type="button" aria-label="Add class" onClick={() => setOpen(true)}>
      <span className="class-create-image" aria-hidden="true">
        <Image src={classroomPhoto} alt="" fill sizes="(max-width: 31rem) 100vw, (max-width: 45rem) 50vw, 33vw" />
      </span>
      <span className="class-create-copy">
        <span className="class-create-kicker">New class</span>
        <strong>Add class</strong>
        <span className="class-create-description">Set up a class, its subjects and class teacher.</span>
        <span className="class-create-action"><span className="class-plus" aria-hidden="true" />Start setup</span>
      </span>
    </button>
    {open && <CreateClassDialog {...data} onClose={() => setOpen(false)} />}
  </>;
}
