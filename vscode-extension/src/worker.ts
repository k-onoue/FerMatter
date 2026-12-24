import { spawn } from "node:child_process";
import { join } from "node:path";

export type Equation = { source: string; kind: "inline" | "block" | "figure" };
export type Target = Equation & {
  id: string;
  file: string;
  line: number;
  endLine: number;
};
export type Scan = { targets: Target[]; files: string[] };
export type Hit =
  | { targetID: string; x: number; y: number; width: number; height: number }
  | { choose: { file: string; line: number } }
  | null;
export type Draft = Equation & {
  color: string;
  fontSize: number;
  template?: { source: string; compiler: string };
};
export type Project = { root: string; main: string; engine: string };
export type Request =
  | { op: "cursor"; text: string; offset: number }
  | { op: "scan"; root: string; main: string }
  | {
      op: "hit";
      document: {
        sourceRoot: string;
        pdfPath: string;
        targets: Omit<Target, "source">[];
      };
      point: { x: number; y: number; page: number; reverse: true };
      choose: boolean;
    }
  | ({
      op: "render";
      draft: Draft & { exportFormat: "svg" };
      useColor: boolean;
      buffers: Record<string, string>;
    } & Partial<Project>)
  | { op: "decode" | "copy"; path: string };

export function run<T>(request: Request, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const exe = join(
      __dirname,
      "fermatter-vscode" + (process.platform === "win32" ? ".exe" : ""),
    );
    const worker = spawn(exe, [], { windowsHide: true, stdio: "pipe" });
    const cancel = () => worker.stdin.end();
    signal?.addEventListener("abort", cancel, { once: true });
    const output: Buffer[] = [];
    let length = 0;
    let diagnostic = "";
    worker.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > 40 * 1024 * 1024) {
        cancel();
        return;
      }
      output.push(chunk);
    });
    worker.stderr.on("data", (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-2000);
    });
    worker.on("error", reject);
    worker.on("close", (code) => {
      signal?.removeEventListener("abort", cancel);
      if (signal?.aborted) return reject(signal.reason);
      if (length > 40 * 1024 * 1024)
        return reject(new Error("FerMatter result exceeds 40 MiB."));
      if (code !== 0)
        return reject(
          new Error(diagnostic || "FerMatter worker exited unexpectedly."),
        );
      try {
        const response = JSON.parse(Buffer.concat(output).toString("utf8"));
        if (response.error !== undefined) throw new Error(response.error);
        resolve(response.result);
      } catch (error) {
        reject(error);
      }
    });
    worker.stdin.on("error", (error) => {
      if (!signal?.aborted) reject(error);
    });
    // One JSON line per process. EOF is the cooperative cancellation signal.
    worker.stdin.write(JSON.stringify(request) + "\n");
  });
}

// Superseded operations must not publish an old render, even when it just completed.
export class Latest {
  private current?: AbortController;
  cancel() {
    this.current?.abort();
    this.current = undefined;
  }
  start() {
    this.cancel();
    this.current = new AbortController();
    return this.current.signal;
  }
}
