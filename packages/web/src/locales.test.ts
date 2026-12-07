import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ru from './locales/ru.json';
import zh from './locales/zh.json';

/**
 * Every screen text is in Chinese and Russian too (NFR-9): the same keys as English, with each language's plural forms
 * where English has _one and _other, and the same {{placeholders}} and $t(...) references.
 */
type Texts = { [key: string]: string | Texts };

function flat(texts: Texts, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [key, value] of Object.entries(texts)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else flat(value, path, out);
  }
  return out;
}

const PLURALS = { zh: ['other'], ru: ['one', 'few', 'many', 'other'] } as const;
const marks = (text: string) => [...text.matchAll(/\{\{\s*[a-zA-Z0-9_.]+\s*\}\}|\$t\([^)]*\)/g)].map((match) => match[0].replace(/\s+/g, '')).sort();

describe('screen texts in Chinese and Russian', () => {
  const english = flat(en as Texts);

  it.each([
    ['zh', zh],
    ['ru', ru],
  ] as const)('has every English text in %s, with its placeholders', (language, translation) => {
    const texts = flat(translation as Texts);
    // The keys each language needs, and the English text each stands for.
    const expected = new Map<string, string>();
    for (const [key, text] of Object.entries(english)) {
      const plural = /^(.*)_(one|other)$/.exec(key);
      if (plural && english[`${plural[1]}_one`] !== undefined && english[`${plural[1]}_other`] !== undefined) {
        for (const form of PLURALS[language]) expected.set(`${plural[1]}_${form}`, english[`${plural[1]}_other`]!);
      } else expected.set(key, text);
    }
    const missing = [...expected.keys()].filter((key) => typeof texts[key] !== 'string' || texts[key]!.trim() === '');
    expect(missing, `missing from locales/${language}.json`).toEqual([]);
    expect(Object.keys(texts).filter((key) => !expected.has(key)), 'no longer in English').toEqual([]);
    const changed = [...expected].filter(([key, text]) => {
      // A singular form may leave out the count ("один товар").
      const wanted = marks(text).filter((mark) => !(mark === '{{count}}' && /_one$/.test(key)));
      const got = marks(texts[key]!);
      return wanted.some((mark) => !got.includes(mark)) || got.some((mark) => !marks(text).includes(mark));
    });
    expect(changed.map(([key]) => key), 'placeholders lost or added').toEqual([]);
  });
});
