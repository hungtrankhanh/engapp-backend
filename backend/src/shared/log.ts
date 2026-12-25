// Structured logging for every Lambda (docs/LOGGING.md). One flat JSON object per line, written
// straight to stdout so Logs Insights discovers the fields. Only allowlisted fields are written,
// so a body, password, token or key can never reach the logs by mistake.
export type Level = "DEBUG" | "INFO" | "WARN" | "ERROR";
export type Fields = Record<string, unknown>;
export type Write = (line: string) => void;

export interface Logger {
  debug(event: string, fields?: Fields): void;
  info(event: string, fields?: Fields): void;
  warn(event: string, fields?: Fields): void;
  error(event: string, fields?: Fields): void;
}

export interface LoggerOptions {
  service: string;
  requestId: string;
  level?: string | undefined;
  write?: Write;
}

/** The fields of docs/LOGGING.md §2. Add a field there and here together. */
const allowed = new Set([
  "tester",
  "admin",
  "method",
  "path",
  "provider",
  "model",
  "stream",
  "status",
  "upstreamStatus",
  "upstreamRequestId",
  "durationMs",
  "firstByteMs",
  "reason",
  "error",
  "coldStart",
  "target",
  "lockedUntil",
  "bytes",
  "providers",
]);

const rank: Record<Level, number> = { DEBUG: 10, INFO: 20, WARN: 30, ERROR: 40 };

function levelFrom(value: string | undefined): Level {
  const upper = value?.toUpperCase();
  return upper !== undefined && upper in rank ? (upper as Level) : "INFO";
}

function describe(value: unknown): unknown {
  return value instanceof Error ? { name: value.name, message: value.message, stack: value.stack } : value;
}

const stdout: Write = (line) => {
  process.stdout.write(`${line}\n`);
};

export function createLogger({ service, requestId, level, write = stdout }: LoggerOptions): Logger {
  const minimum = rank[levelFrom(level)];
  const emit = (lineLevel: Level) => (event: string, fields: Fields = {}) => {
    if (rank[lineLevel] < minimum) return;
    const line: Fields = { timestamp: new Date().toISOString(), level: lineLevel, service, event, requestId };
    for (const [name, value] of Object.entries(fields)) {
      if (allowed.has(name) && value !== undefined) line[name] = describe(value);
    }
    write(JSON.stringify(line));
  };
  return { debug: emit("DEBUG"), info: emit("INFO"), warn: emit("WARN"), error: emit("ERROR") };
}
