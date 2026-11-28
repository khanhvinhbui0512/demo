import { loadPyodide } from "pyodide";
import excelWheels from "../scripts/excel-wheels.json";
import type { Preview, Results, WorkerReply, WorkerRequest } from "./analysis.types";

const worker = self as DedicatedWorkerGlobalScope;
const runtimeUrl = new URL(import.meta.env.BASE_URL + "runtime/", worker.location.origin).href;
const pythonDir = "/portfolio";
let engine: ReturnType<typeof initialize> | undefined;
let excelPackages: Promise<unknown> | undefined;

async function initialize() {
  const python = await loadPyodide({ indexURL: runtimeUrl });
  const modules = ["data_io.py", "portfolio.py", "browser_bridge.py"];
  const sources = await Promise.all(modules.map(async (name) => {
    const response = await fetch(import.meta.env.BASE_URL + "python/" + name);
    if (!response.ok) throw new Error("Could not load " + name + ".");
    return response.text();
  }));
  await python.loadPackage(["numpy", "pandas", "scipy"]);
  python.FS.mkdir(pythonDir);
  modules.forEach((name, index) => python.FS.writeFile(pythonDir + "/" + name, sources[index]));
  python.runPython("import sys; sys.path.insert(0, '/portfolio'); import browser_bridge");
  return python;
}

async function handle(message: WorkerRequest): Promise<WorkerReply> {
  try {
    engine ??= initialize().catch((error: unknown) => {
      engine = undefined;
      throw new Error("Unable to initialize the Python engine. Check your connection and try again.", { cause: error });
    });
    const python = await engine;
    if (message.filename.toLowerCase().endsWith(".xlsx")) {
      excelPackages ??= python.loadPackage(
        excelWheels.map((entry) => new URL(entry.file_name, runtimeUrl).href),
      ).catch((error: unknown) => {
        excelPackages = undefined;
        throw new Error("Unable to load the Excel reader. Try uploading the workbook again.", { cause: error });
      });
      await excelPackages;
    }
    python.FS.writeFile(pythonDir + "/input", new Uint8Array(message.contents));
    python.globals.set("input_filename", message.filename);
    if (message.type === "analysis") {
      python.globals.set("settings_json", JSON.stringify(message.settings));
    }
    const output: string = python.runPython(
      message.type === "preview"
        ? "browser_bridge.inspect_file(input_filename)"
        : "browser_bridge.analyze_file(input_filename, settings_json)",
    );
    const payload = JSON.parse(output) as { data: Preview | Results } | { error: string };
    if ("error" in payload) return { id: message.id, type: "error", message: payload.error };
    return message.type === "preview"
      ? { id: message.id, type: "preview", data: payload.data as Preview }
      : { id: message.id, type: "analysis", data: payload.data as Results };
  } catch (error) {
    return { id: message.id, type: "error", message: error instanceof Error ? error.message : "Analysis failed." };
  }
}

worker.onmessage = (event: MessageEvent<WorkerRequest>) => {
  void handle(event.data).then((reply) => worker.postMessage(reply));
};
