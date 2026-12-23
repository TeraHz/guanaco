export interface SharedTaskDraft {
  title: string;
  description: string;
}

const MAX_SHARED_TITLE_LEN = 250;
const MAX_SHARED_DESC_LEN = 10000;

/**
 * Truncates a string to at most `maxLen` UTF-16 code units without bisecting a surrogate pair.
 */
function safeTruncate(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  let end = maxLen;
  if (end > 0) {
    const lastCode = str.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end -= 1;
    }
  }
  return str.slice(0, end);
}

/**
 * Converts Android `ACTION_SEND` (`EXTRA_SUBJECT`, `EXTRA_TEXT`) payloads into a clean task title + description draft.
 * Preserves long single-line URLs/text (>250 chars) in `description` instead of truncating them away.
 */
export function parseSharedTextToTaskDraft(
  subject?: string | null,
  text?: string | null
): SharedTaskDraft | null {
  const cleanSubject = typeof subject === 'string' ? subject.replace(/\r\n/g, '\n').trim() : '';
  const cleanText = typeof text === 'string' ? text.replace(/\r\n/g, '\n').trim() : '';

  if (!cleanSubject && !cleanText) {
    return null;
  }

  if (cleanSubject && cleanText) {
    if (cleanSubject === cleanText) {
      if (cleanSubject.length > MAX_SHARED_TITLE_LEN) {
        return {
          title: `${safeTruncate(cleanSubject, MAX_SHARED_TITLE_LEN - 1)}…`,
          description: safeTruncate(cleanSubject, MAX_SHARED_DESC_LEN),
        };
      }
      return {
        title: cleanSubject,
        description: '',
      };
    }
    return {
      title: safeTruncate(cleanSubject, MAX_SHARED_TITLE_LEN),
      description: safeTruncate(cleanText, MAX_SHARED_DESC_LEN),
    };
  }

  const single = cleanSubject || cleanText;
  const lines = single
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return null;
  }

  const [firstLine, ...rest] = lines;
  if (rest.length === 0 && firstLine.length > MAX_SHARED_TITLE_LEN) {
    return {
      title: `${safeTruncate(firstLine, MAX_SHARED_TITLE_LEN - 1)}…`,
      description: safeTruncate(firstLine, MAX_SHARED_DESC_LEN),
    };
  }

  return {
    title: safeTruncate(firstLine, MAX_SHARED_TITLE_LEN),
    description: safeTruncate(rest.join('\n'), MAX_SHARED_DESC_LEN),
  };
}
