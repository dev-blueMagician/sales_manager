/**
 * Messages written in English in the code (the server's errors and field messages, and what the shared checks say)
 * in another language. `locales/<language>.json` maps each English message, with {0}, {1}... for the parts filled
 * in, to its translation; `messages.test.ts` (in the server) keeps every message in the code in both lists. A message
 * missing from a list stays in English. The server translates what it sends (`http/messages.ts`); the browser, what
 * the shared checks say there (reading an import file).
 */
import ru from './locales/ru.json' with { type: 'json' };
import zh from './locales/zh.json' with { type: 'json' };
import type { Language } from './schemas';

interface Catalogue {
  exact: Map<string, string>;
  /** Messages with parts filled in, the longest fixed text first, so the most specific matches. */
  patterns: Array<{ regex: RegExp; translation: string }>;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(messages: Record<string, string>): Catalogue {
  const exact = new Map<string, string>();
  const patterns: Array<{ regex: RegExp; translation: string; fixed: number }> = [];
  for (const [english, translation] of Object.entries(messages)) {
    if (!/\{\d+\}/.test(english)) {
      exact.set(english, translation);
      continue;
    }
    // The parts are matched in the English order; the translation puts each where it belongs.
    const order: number[] = [];
    const source = english
      .split(/(\{\d+\})/)
      .map((piece) => {
        const slot = /^\{(\d+)\}$/.exec(piece);
        if (!slot) return escape(piece);
        order.push(Number(slot[1]));
        return '([\\s\\S]+?)';
      })
      .join('');
    const numbered = translation.replace(/\{(\d+)\}/g, (_match, n: string) => `{${order.indexOf(Number(n))}}`);
    patterns.push({ regex: new RegExp(`^${source}$`), translation: numbered, fixed: english.replace(/\{\d+\}/g, '').length });
  }
  patterns.sort((a, b) => b.fixed - a.fixed);
  return { exact, patterns };
}

/** The translations of the messages, by language; English has none. */
export const MESSAGE_TRANSLATIONS: Partial<Record<Language, Record<string, string>>> = { zh, ru };

const catalogues = new Map<Language, Catalogue>();

/** A message in the language; a part filled in that is itself a message ("That sale") is translated too. */
export function translateMessage(message: string, language: Language): string {
  const messages = MESSAGE_TRANSLATIONS[language];
  if (!messages) return message;
  let catalogue = catalogues.get(language);
  if (!catalogue) {
    catalogue = compile(messages);
    catalogues.set(language, catalogue);
  }
  const exact = catalogue.exact.get(message);
  if (exact !== undefined) return exact;
  for (const { regex, translation } of catalogue.patterns) {
    const match = regex.exec(message);
    if (!match) continue;
    return translation.replace(/\{(\d+)\}/g, (_text, n: string) => {
      const part = match[Number(n) + 1] ?? '';
      return catalogue.exact.get(part) ?? part;
    });
  }
  return message;
}
