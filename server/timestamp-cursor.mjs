import { ApiError } from "./accounts.mjs";

const cursorId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const cursorTime = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function encodeTimestampCursor(time, id) {
  return Buffer.from(JSON.stringify([time, id])).toString("base64url");
}

export function timestampCursor(params, invalidCursorMessage) {
  const after = params.getAll("after");
  if (!after.length) return [null, null];
  if (after.length === 1 && /^[A-Za-z0-9_-]{1,160}$/.test(after[0])) {
    try {
      const encoded = Buffer.from(after[0], "base64url");
      const key = JSON.parse(encoded.toString("utf8"));
      if (encoded.toString("base64url") === after[0] && Array.isArray(key) && key.length === 2) {
        const [time, id] = key;
        if (typeof id === "string" && cursorId.test(id) && typeof time === "string" && cursorTime.test(time)) {
          // Validate the calendar without rounding PostgreSQL's sort key.
          const milliseconds = `${time.slice(0, 23)}Z`;
          if (new Date(milliseconds).toISOString() === milliseconds) return [time, id];
        }
      }
    } catch { /* Invalid cursors never reach a database cast. */ }
  }
  throw new ApiError(400, invalidCursorMessage);
}
