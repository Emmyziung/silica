"use client";

const dialogId = "school-sign-up-preview";

export function SignupButton() {
  return (
    <button
      type="button"
      className="cta"
      aria-haspopup="dialog"
      aria-controls={dialogId}
      onClick={(event) => {
        const dialog = document.getElementById(dialogId);
        if (dialog instanceof HTMLDialogElement && !dialog.open) {
          event.currentTarget.focus({ preventScroll: true });
          dialog.showModal();
        }
      }}
    >
      Sign up your school
    </button>
  );
}

export function SignupPreview() {
  return (
    <dialog
      id={dialogId}
      aria-labelledby="sign-up-title"
      aria-describedby="sign-up-description"
      className="signup-dialog"
    >
      <h2 id="sign-up-title" className="section-title text-forest">
        School sign-up preview
      </h2>
      <p id="sign-up-description" className="mt-3 text-muted">
        Online sign-up is coming soon. Here’s how getting started will work.
      </p>
      <ol className="my-7 list-decimal space-y-3 pl-6 marker:font-semibold marker:text-terracotta">
        <li>Register your school and verify your email.</li>
        <li>Once your school is approved, sign in and set up your term.</li>
        <li>Purchase the credits you need and allocate them to students.</li>
      </ol>
      <form method="dialog">
        <button type="submit" className="cta">Close preview</button>
      </form>
    </dialog>
  );
}
