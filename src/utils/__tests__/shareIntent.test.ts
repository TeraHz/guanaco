import { parseSharedTextToTaskDraft } from '../shareIntent';

describe('parseSharedTextToTaskDraft', () => {
  it('returns null for empty or whitespace-only payloads', () => {
    expect(parseSharedTextToTaskDraft(null, null)).toBeNull();
    expect(parseSharedTextToTaskDraft('   ', '\n\t')).toBeNull();
  });

  it('uses subject as title and text/URL as description when both are provided', () => {
    expect(
      parseSharedTextToTaskDraft('Check out this recipe', 'https://example.com/pasta')
    ).toEqual({
      title: 'Check out this recipe',
      description: 'https://example.com/pasta',
    });
  });

  it('deduplicates when subject and text are identical', () => {
    expect(parseSharedTextToTaskDraft('Buy milk', 'Buy milk')).toEqual({
      title: 'Buy milk',
      description: '',
    });
  });

  it('splits multi-line shared text into title (first line) and description (remaining lines)', () => {
    expect(
      parseSharedTextToTaskDraft(null, 'Weekend Packing\nPassport\nCharger')
    ).toEqual({
      title: 'Weekend Packing',
      description: 'Passport\nCharger',
    });
  });

  it('preserves long single-line URLs (>250 chars) in description without bisecting emoji surrogates', () => {
    const longUrl = 'https://example.com/item?' + 'a=1&'.repeat(80);
    const draft = parseSharedTextToTaskDraft(null, longUrl);
    expect(draft).not.toBeNull();
    expect(draft!.title.endsWith('…')).toBe(true);
    expect(draft!.title.length).toBeLessThanOrEqual(250);
    expect(draft!.description).toBe(longUrl);

    const emojiBoundary = 'x'.repeat(248) + '🎉' + 'tail';
    const emojiDraft = parseSharedTextToTaskDraft(null, emojiBoundary);
    expect(emojiDraft).not.toBeNull();
    // Must not end with an unpaired high surrogate before '…'
    const charBeforeEllipsis = emojiDraft!.title.charCodeAt(emojiDraft!.title.length - 2);
    expect(charBeforeEllipsis >= 0xd800 && charBeforeEllipsis <= 0xdbff).toBe(false);
    expect(emojiDraft!.description).toBe(emojiBoundary);
  });
});
