import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const isWin = process.platform === "win32";
const venvPython = path.join(
  rootDir,
  "services",
  "chaos-engine",
  ".venv",
  isWin ? "Scripts" : "bin",
  isWin ? "python.exe" : "python"
);
const pythonBin = fs.existsSync(venvPython) ? venvPython : isWin ? "python" : "python3";

const services = [
  {
    name: "SANDBOX",
    color: "\x1b[35m",
    cmd: "node",
    args: ["--watch", "services/sandbox/src/index.js"],
    cwd: rootDir,
  },
  {
    name: "CHAOS-PY",
    color: "\x1b[33m",
    cmd: pythonBin,
    args: ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"],
    cwd: path.join(rootDir, "services", "chaos-engine"),
  },
  {
    name: "ORCHESTRATOR",
    color: "\x1b[36m",
    cmd: "node",
    args: ["--watch", "services/orchestrator/src/index.js"],
    cwd: rootDir,
  },
  {
    name: "WEB-UI",
    color: "\x1b[32m",
    cmd: isWin ? "npm.cmd" : "npm",
    args: ["--prefix", "apps/web", "run", "dev"],
    cwd: rootDir,
  },
];

const reset = "\x1b[0m";
const children = [];

function prefixStream(stream, label, color) {
  let buffer = "";
  stream.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim().length > 0) {
        console.log(`${color}[${label}]${reset} ${line}`);
      }
    }
  });
}

for (const svc of services) {
  const child = spawn(svc.cmd, svc.args, {
    cwd: svc.cwd,
    env: { ...process.env },
    stdio: ["ignore", "pipe", "pipe"],
    shell: isWin && svc.cmd.endsWith(".cmd"),
  });

  prefixStream(child.stdout, svc.name, svc.color);
  prefixStream(child.stderr, svc.name, svc.color);

  child.on("exit", (code) => {
    console.log(`${svc.color}[${svc.name}]${reset} exited with code ${code}`);
  });

  children.push(child);
}

function shutdown() {
  console.log("\nShutting down FaultLine services...");
  for (const child of children) {
    if (!child.killed && child.pid) {
      if (isWin) {
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        child.kill();
      }
    }
  }
  setTimeout(() => process.exit(0), 300);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
