const verifiedBase = "https://marketplace.moveworks.com/api/purple-suite";
const maxPages = 25;
const maxPageBytes = 2 * 1024 * 1024;
const maxPullBytes = 16 * 1024 * 1024;
const maxCursorLength = 4096;
const pullTimeoutMs = 20_000;

const listLimits = {
  "/crm/accounts": 100,
  "/crm/opportunities": 20,
  "/crm/activities": 100,
  "/pages/pages": 20,
} as const;

const messages = {
  authentication: "PurpleSuite authentication or authorization failed.",
  configuration: "PurpleSuite read configuration is invalid.",
  incomplete_pull: "PurpleSuite returned an incomplete list.",
  invalid_response: "PurpleSuite returned an invalid response.",
  limit_exceeded: "PurpleSuite exceeded the read limit.",
  timeout: "PurpleSuite read timed out.",
  unavailable: "PurpleSuite read failed.",
};

export class PurpleReadError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "PurpleReadError";
    this.code = code;
  }
}

export type PurpleReadConfig = {
  baseUrl: string;
  instanceId: string;
  apiToken: string;
};

export type PurpleFetch = (url: URL, init: RequestInit) => Promise<Response>;
export type JsonObject = Record<string, unknown>;
export type PurpleRow = JsonObject & { id: string };
type ListPath = keyof typeof listLimits;
type ReadList = (path: ListPath) => Promise<PurpleRow[]>;

export function jsonObject(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

export function readId(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.length > 0 &&
    value === value.trim() &&
    !/[\r\n\0]/.test(value)
    ? value
    : undefined;
}

async function readJson(
  response: Response,
  consume: (bytes: number) => void,
): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null && Number(contentLength) > maxPageBytes) {
    void response.body?.cancel().catch(() => {});
    throw new PurpleReadError("limit_exceeded");
  }
  if (!response.body) throw new PurpleReadError("invalid_response");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxPageBytes) throw new PurpleReadError("limit_exceeded");
      consume(value.byteLength);
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join(""));
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof PurpleReadError) throw error;
    throw new PurpleReadError("invalid_response");
  } finally {
    reader.releaseLock();
  }
}

export function createPurpleReader(
  { baseUrl, instanceId, apiToken }: PurpleReadConfig,
  fetchResponse: PurpleFetch,
) {
  if (
    (baseUrl !== verifiedBase && baseUrl !== `${verifiedBase}/`) ||
    typeof instanceId !== "string" ||
    instanceId !== instanceId.trim() ||
    !/^[a-z0-9._-]{1,1500}$/i.test(instanceId) ||
    instanceId === "." ||
    instanceId === ".." ||
    typeof apiToken !== "string" ||
    apiToken !== apiToken.trim() ||
    !/^[a-z0-9._~+/-]+=*$/i.test(apiToken)
  ) {
    throw new PurpleReadError("configuration");
  }
  const headers = new Headers({
    Accept: "application/json",
    Authorization: `Bearer ${apiToken}`,
    "X-Instance-ID": instanceId,
  });

  return async function runPull<T>(pull: (list: ReadList) => Promise<T>) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new PurpleReadError("timeout"));
        controller.abort();
      }, pullTimeoutMs);
    });
    let bytes = 0;
    function consume(size: number) {
      bytes += size;
      if (bytes > maxPullBytes) throw new PurpleReadError("limit_exceeded");
    }

    async function list(path: ListPath): Promise<PurpleRow[]> {
      const rows: PurpleRow[] = [];
      const ids = new Set<string>();
      const cursors = new Set<string>();
      const limit = listLimits[path];
      let cursor: string | null = null;
      let total: number | undefined;
      for (let page = 0; page < maxPages; page++) {
        if (controller.signal.aborted) throw new PurpleReadError("timeout");
        const url = new URL(`${verifiedBase}${path}`);
        url.searchParams.set("limit", String(limit));
        if (cursor !== null) url.searchParams.set("cursor", cursor);
        let response: Response;
        try {
          response = await fetchResponse(url, {
            method: "GET",
            headers: new Headers(headers),
            redirect: "error",
            signal: controller.signal,
          });
        } catch {
          throw new PurpleReadError("unavailable");
        }
        if (
          controller.signal.aborted ||
          response.redirected ||
          response.status !== 200
        ) {
          void response.body?.cancel().catch(() => {});
          if (controller.signal.aborted) throw new PurpleReadError("timeout");
          if (response.status === 401 || response.status === 403) {
            throw new PurpleReadError("authentication");
          }
          throw new PurpleReadError(
            response.status === 206 ? "incomplete_pull" : "unavailable",
          );
        }
        const payload = jsonObject(await readJson(response, consume));
        if (
          !payload ||
          !Array.isArray(payload.data) ||
          typeof payload.total !== "number" ||
          !Number.isSafeInteger(payload.total) ||
          payload.total < 0 ||
          (payload.nextCursor !== null &&
            (typeof payload.nextCursor !== "string" ||
              payload.nextCursor.trim().length === 0))
        ) {
          throw new PurpleReadError("invalid_response");
        }
        if (
          payload.total > maxPages * limit ||
          (payload.nextCursor?.length ?? 0) > maxCursorLength
        ) {
          throw new PurpleReadError("limit_exceeded");
        }
        total ??= payload.total;
        if (
          total !== payload.total ||
          payload.data.length > limit ||
          rows.length + payload.data.length > total
        ) {
          throw new PurpleReadError("incomplete_pull");
        }
        for (const item of payload.data) {
          const row = jsonObject(item);
          const id = readId(row?.id);
          if (!row || !id) throw new PurpleReadError("invalid_response");
          if (ids.has(id)) throw new PurpleReadError("incomplete_pull");
          ids.add(id);
          rows.push({ ...row, id });
        }
        cursor = payload.nextCursor;
        if (cursor === null) {
          if (rows.length !== total) {
            throw new PurpleReadError("incomplete_pull");
          }
          return rows;
        }
        if (
          payload.data.length === 0 ||
          rows.length === total ||
          cursors.has(cursor)
        ) {
          throw new PurpleReadError("incomplete_pull");
        }
        cursors.add(cursor);
      }
      throw new PurpleReadError("limit_exceeded");
    }

    try {
      // List cursors are not delta checkpoints; no cursor survives this pull.
      return await Promise.race([deadline, pull(list)]);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  };
}
