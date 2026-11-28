import type { Operation, WorkerReply } from "./analysis.types";

type Success = Exclude<WorkerReply, { type: "error" }>;

let worker: Worker | undefined;
let nextId = 0;
const requests = new Map<number, {
  resolve: (reply: Success) => void;
  reject: (error: Error) => void;
}>();

function connect() {
  const connection = new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" });
  connection.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    const request = requests.get(data.id);
    if (!request) return;
    requests.delete(data.id);
    if (data.type === "error") request.reject(new Error(data.message));
    else request.resolve(data);
  };
  connection.onerror = () => {
    const error = new Error("The analysis worker stopped. Try loading the data again.");
    requests.forEach((request) => request.reject(error));
    requests.clear();
    connection.terminate();
    worker = undefined;
  };
  return connection;
}

export function requestAnalysis(operation: Operation): Promise<Success> {
  worker ??= connect();
  const connection = worker;
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject });
    try {
      // Keep the CSV available on the main thread for another analysis.
      connection.postMessage({ ...operation, id });
    } catch (error) {
      requests.delete(id);
      reject(error);
    }
  });
}
