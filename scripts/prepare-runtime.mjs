/** Stage the pinned Pyodide runtime and verified scientific wheels as static assets. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const distribution = resolve(root, "node_modules/pyodide");
const output = resolve(root, "public/runtime");
const lock = JSON.parse(await readFile(resolve(distribution, "pyodide-lock.json"), "utf8"));
const manifest = JSON.parse(await readFile(resolve(distribution, "package.json"), "utf8"));
const excelWheels = JSON.parse(await readFile(resolve(root, "scripts/excel-wheels.json"), "utf8"));
const cdnPaths = ["cdn.jsdelivr.net", "gcore.jsdelivr.net"].map(
  (host) => "https://" + host + "/pyodide/v" + manifest.version + "/full/",
);
const core = ["pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const packages = new Map();

function include(name) {
  if (packages.has(name)) return;
  const entry = lock.packages[name];
  packages.set(name, entry);
  entry.depends.forEach(include);
}

async function hasMatchingHash(file, sha256) {
  try {
    const contents = await readFile(file);
    return createHash("sha256").update(contents).digest("hex") === sha256;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

async function fetchWheel(entry, urls = cdnPaths.map((cdn) => cdn + entry.file_name)) {
  const failures = [];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
      if (!response.ok) throw new Error(entry.file_name + " HTTP " + response.status);
      const wheel = Buffer.from(await response.arrayBuffer());
      if (createHash("sha256").update(wheel).digest("hex") !== entry.sha256) {
        throw new Error("Pyodide wheel checksum mismatch: " + entry.file_name);
      }
      await writeFile(resolve(output, entry.file_name), wheel);
      return;
    } catch (error) {
      failures.push(error);
    }
  }
  throw new AggregateError(failures, "Could not fetch " + entry.file_name);
}

function unpackWheels(archive, wanted) {
  const tar = process.platform === "win32" ? "tar.exe" : "tar";
  const members = execFileSync(tar, ["-tf", archive], { encoding: "utf8" }).split(/\r?\n/);
  const selected = wanted.map(({ file_name }) => members.find((entry) => posix.basename(entry) === file_name));
  if (selected.some((entry) => !entry)) throw new Error("The archive lacks one or more pinned Pyodide wheels.");
  const folder = posix.dirname(selected[0]);
  if (selected.some((entry) => posix.dirname(entry) !== folder)) {
    throw new Error("The Pyodide wheels must share a directory in the archive.");
  }
  const depth = folder.split("/").filter((part) => part && part !== ".").length;
  execFileSync(tar, ["-xf", archive, "-C", output, "--strip-components", String(depth), ...selected], {
    stdio: "inherit",
  });
}

["numpy", "pandas", "scipy"].forEach(include);
await mkdir(output, { recursive: true });
await Promise.all(core.map((name) => copyFile(resolve(distribution, name), resolve(output, name))));
const missing = [];
for (const entry of packages.values()) {
  if (!(await hasMatchingHash(resolve(output, entry.file_name), entry.sha256))) missing.push(entry);
}

if (missing.length && process.argv[2]) {
  unpackWheels(resolve(process.argv[2]), missing);
} else if (missing.length) {
  try {
    await Promise.all(missing.map((entry) => fetchWheel(entry)));
  } catch (error) {
    const archiveName = "pyodide-" + manifest.version + ".tar.bz2";
    throw new Error(
      "Could not download the Pyodide wheels. Download " + archiveName +
      " from the official Pyodide release and run npm run prepare:runtime -- <archive path>.",
      { cause: error },
    );
  }
}

for (const entry of missing) {
  if (!(await hasMatchingHash(resolve(output, entry.file_name), entry.sha256))) {
    throw new Error("Pyodide wheel checksum mismatch: " + entry.file_name);
  }
}
await Promise.all(excelWheels.map(async (entry) => {
  if (!(await hasMatchingHash(resolve(output, entry.file_name), entry.sha256))) {
    await fetchWheel(entry, [entry.url]);
  }
}));
console.log("Prepared Pyodide " + manifest.version + " and " + (packages.size + excelWheels.length) + " verified wheels.");
