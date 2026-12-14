import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { e2eApiDirectory, e2eEnvironment } from "./e2e-database.mjs";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("An E2E command is required.");

const child = spawn(command, args, {
  cwd: fileURLToPath(e2eApiDirectory),
  env: e2eEnvironment(),
  stdio: "inherit",
});

child.once("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
