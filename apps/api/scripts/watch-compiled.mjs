import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { once } from "node:events";

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error("Start the API watcher with pnpm.");

let server;
let timer;
let building = false;
let pending = false;
let stopping = false;

function launch(...args) {
  const child = spawn(process.execPath, args, { stdio: "inherit" });
  child.on("error", (error) => console.error(error));
  return child;
}

async function stopServer() {
  if (!server) return;
  const child = server;
  server = undefined;
  const closed = once(child, "close");
  child.kill("SIGTERM");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 5_000);
  try {
    await closed;
  } finally {
    clearTimeout(timeout);
  }
}

async function rebuild() {
  if (building || stopping || !pending) return;
  building = true;
  pending = false;
  try {
    const [code] = await once(launch(pnpm, "run", "build"), "close");
    if (code !== 0 || stopping || pending) return;
    await stopServer();
    if (stopping) return;
    const child = launch("dist/server.js");
    server = child;
    child.once("close", () => { if (server === child) server = undefined; });
  } catch (error) {
    console.error(error);
  } finally {
    building = false;
    if (pending && !stopping) scheduleBuild();
  }
}

function scheduleBuild() {
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(() => void rebuild(), 250);
}

const watchers = [
  watch("src", { recursive: true }, (_event, name) => {
    if (!name || (!/^generated[/\\]/u.test(name) && /\.(?:ts|js|json)$/u.test(name))) scheduleBuild();
  }),
  watch("prisma", { recursive: true }, (_event, name) => {
    if (!name || name.endsWith(".prisma")) scheduleBuild();
  }),
  watch(".", (_event, name) => {
    if (name && /^.+\.ts$|^tsconfig.*\.json$/u.test(name)) scheduleBuild();
  }),
];

function shutdown() {
  stopping = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  void stopServer().catch(console.error);
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
scheduleBuild();
