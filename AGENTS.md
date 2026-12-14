# Project collaboration instructions

## Handoff after completing work

Do not hand work back with only a general statement such as “everything is working.” Keep the user informed by summarizing the most important work completed, even when listing every small edit would be impractical.

Every implementation or testing handoff should include:

- the main things that were done;
- the important files, systems, or behavior that changed;
- the practical effect of those changes;
- what the user should now expect or how they can use the result;
- the verification performed, with concrete pass/fail results;
- any remaining limitation, warning, failure, or recommended next step.

Distinguish clearly between verified behavior and assumptions. Do not describe the project as perfect or fully working when only a defined portion was tested.

## Commit and push cadence

Do not allow completed work to accumulate into one large unpushed change. After a coherent checkpoint is verified, commit it with an accurate message and push it to the configured upstream branch. Keep separate concerns in separate commits where practical. Never push a broken or partially verified checkpoint merely to satisfy cadence, and never include secrets, environment files, credentials, or unrelated user work in a commit.
