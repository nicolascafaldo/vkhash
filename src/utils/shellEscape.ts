/**
 * POSIX shell argument escaping for generated Linux CLI snippets.
 * Strips control characters (CR/LF/NUL) and single-quotes any argument
 * containing shell metacharacters or whitespace.
 */
const SAFE_BARE_TOKEN = /^[a-zA-Z0-9._/:@,-]+$/;

export function shellEscapeArg(raw: string): string {
  const cleaned = raw.replace(/[\r\n\0]/g, '').trim();
  if (cleaned.length === 0) {
    return "''";
  }
  if (SAFE_BARE_TOKEN.test(cleaned)) {
    return cleaned;
  }
  return `'${cleaned.replace(/'/g, `'\\''`)}'`;
}
