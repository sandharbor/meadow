/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import {
  spawn,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import http from "node:http";
import path from "node:path";
import type { Readable } from "node:stream";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { MINIO_ACCESS_KEY_ID, MINIO_SECRET_ACCESS_KEY } from "./minio.js";

const MODULE_DIR = path.resolve(import.meta.dirname, "..");

const WEB_CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export interface InProcessWebServer {
  port: number;
  url: string;
  stop: () => Promise<void>;
}

/**
 * In-process MinIO HTTP proxy for long-lived worker partitions.
 * Matches scripts/start_web_server.ts behavior without spawning a child runtime.
 */
export async function startInProcessWebServer(options: {
  minioEndpoint: string;
  minioBucket: string;
  port?: number;
}): Promise<InProcessWebServer> {
  const s3 = new S3Client({
    endpoint: options.minioEndpoint,
    region: "us-west-2",
    forcePathStyle: true,
    credentials: {
      accessKeyId: MINIO_ACCESS_KEY_ID,
      secretAccessKey: MINIO_SECRET_ACCESS_KEY,
    },
  });

  const server = http.createServer(async (req, res) => {
    if (!req.url || req.method !== "GET") {
      res.writeHead(405);
      res.end("Method Not Allowed");
      return;
    }

    const urlPath = decodeURIComponent(req.url.split("?")[0]);
    const key = urlPath.replace(/^\//, "");
    if (!key) {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    try {
      const result = await s3.send(
        new GetObjectCommand({ Bucket: options.minioBucket, Key: key }),
      );
      const ext = path.extname(key).toLowerCase();
      res.writeHead(200, { "Content-Type": WEB_CONTENT_TYPES[ext] || "application/octet-stream" });
      const body = result.Body as Readable;
      body.pipe(res);
    } catch (err: unknown) {
      const code = (err as { name?: string }).name;
      if (code === "NoSuchKey" || code === "NotFound") {
        res.writeHead(404);
        res.end("Not Found");
      } else {
        res.writeHead(500);
        res.end("Internal Server Error");
      }
    }
  });

  const bindPort = (requestedPort: number) =>
    new Promise<number>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          reject(new Error("In-process web server did not receive a TCP address"));
          return;
        }
        resolve(addr.port);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(requestedPort, "127.0.0.1");
    });

  let actualPort: number;
  try {
    actualPort = options.port ? await bindPort(options.port).catch(() => bindPort(0)) : await bindPort(0);
  } catch (err) {
    s3.destroy();
    throw err;
  }

  return {
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    stop: async () => {
      await new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      s3.destroy();
    },
  };
}

export interface WebServerProcess {
  process: ChildProcessWithoutNullStreams;
  port: number;
  url: string;
  diagnostics: () => string;
}

export interface StartWebServerOptions {
  minioEndpoint: string;
  minioBucket: string;
  /** Bind this port; 0 lets the operating system choose atomically. */
  port?: number;
  timeoutMs?: number;
}

function formatExit(
  code: number | null,
  signal: NodeJS.Signals | null,
  stderr: string,
): Error {
  const details = stderr.trim();
  return new Error(
    `Local web server exited before readiness (code=${code}, signal=${signal})` +
    (details ? `\n${details}` : ""),
  );
}

/**
 * Serve a partition's bucket over HTTP, as CloudFront serves S3 in production.
 * A requested port that is already taken falls back to an OS-chosen port.
 */
export async function startWebServer(options: StartWebServerOptions): Promise<WebServerProcess> {
  if (options.port) {
    try {
      return await spawnWebServer({ ...options, port: options.port });
    } catch {
      // The preferred port is busy; any port serves the same bucket.
    }
  }
  return await spawnWebServer({ ...options, port: 0 });
}

function spawnWebServer({
  minioEndpoint,
  minioBucket,
  port = 0,
  timeoutMs = 15_000,
}: StartWebServerOptions): Promise<WebServerProcess> {
  const scriptPath = path.join(MODULE_DIR, "scripts/start_web_server.ts");
  const proc = spawn(
    process.execPath,
    ["--import", "tsx", scriptPath, String(port)],
    {
      cwd: MODULE_DIR,
      env: {
        ...process.env,
        MINIO_ENDPOINT: minioEndpoint,
        MINIO_BUCKET: minioBucket,
      },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  proc.stdin.end();
  proc.stdout.setEncoding("utf8");
  proc.stderr.setEncoding("utf8");

  let stdout = "";
  let stderr = "";
  proc.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (
      error: Error | null,
      readiness?: { port: number; url: string },
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      proc.stdout.off("data", onStdout);
      proc.off("exit", onExit);

      if (error) {
        if (proc.exitCode === null && proc.signalCode === null) {
          proc.kill("SIGTERM");
        }
        reject(error);
        return;
      }

      proc.stdout.resume();
      resolve({
        process: proc,
        port: readiness!.port,
        url: readiness!.url,
        diagnostics: () => stderr.trim(),
      });
    };

    const onStdout = (chunk: string) => {
      stdout += chunk;
      const newline = stdout.indexOf("\n");
      if (newline < 0) return;

      const line = stdout.slice(0, newline).trim();
      try {
        const parsed = JSON.parse(line) as { port?: unknown; url?: unknown };
        if (
          typeof parsed.port !== "number" ||
          !Number.isInteger(parsed.port) ||
          parsed.port <= 0 ||
          typeof parsed.url !== "string"
        ) {
          throw new Error(`Invalid readiness payload: ${line}`);
        }
        finish(null, { port: parsed.port, url: parsed.url });
      } catch (error) {
        finish(
          new Error(
            `Local web server emitted invalid readiness output: ${String(error)}` +
            (stderr.trim() ? `\n${stderr.trim()}` : ""),
          ),
        );
      }
    };

    const onExit = (
      code: number | null,
      signal: NodeJS.Signals | null,
    ) => {
      finish(formatExit(code, signal, stderr));
    };

    const timeout = setTimeout(() => {
      finish(
        new Error(
          `Timed out waiting ${timeoutMs}ms for local web server readiness` +
          (stderr.trim() ? `\n${stderr.trim()}` : ""),
        ),
      );
    }, timeoutMs);

    proc.stdout.on("data", onStdout);
    proc.on("exit", onExit);
  });
}

export async function stopWebServer(
  proc: ChildProcessWithoutNullStreams,
  timeoutMs = 3_000,
): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return;

  proc.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill("SIGKILL");
      }
      resolve();
    }, timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}
