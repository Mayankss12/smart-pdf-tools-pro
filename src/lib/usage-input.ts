// Tool keys are short slugs such as "merge" or "n-up-pdf". Anything else is
// stored as "unknown" so a caller cannot fill the database with large values.
const TOOL_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOOL_KEY_MAX_LENGTH = 64;

export function normalizeToolKey(value: unknown) {
  if (typeof value !== "string" || value.length > TOOL_KEY_MAX_LENGTH * 2) {
    return "unknown";
  }

  const cleaned = value.trim().toLowerCase();

  return cleaned.length <= TOOL_KEY_MAX_LENGTH && TOOL_KEY_PATTERN.test(cleaned)
    ? cleaned
    : "unknown";
}
