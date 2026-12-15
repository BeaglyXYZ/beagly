import { bodyLimit } from "hono/body-limit";

export const BODY_LIMIT_BYTES = 16 * 1024;

export const bodyLimitJson = bodyLimit({
  maxSize: BODY_LIMIT_BYTES,
  onError: (c) =>
    c.json(
      {
        error: { code: "payload_too_large", message: "The request body is larger than 16 KB." },
      },
      413,
    ),
});

export const frontendOrigins = (value: string): string[] =>
  value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
