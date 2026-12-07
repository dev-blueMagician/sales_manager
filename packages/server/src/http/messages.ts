/**
 * The server's messages in the browser's language. The browser names its language in the X-SM-Language header, and
 * `translateResponses` translates the texts people see in what goes back: an error's message and field messages, and
 * the few text fields of documents (why one can't be reversed or voided, an approval's description). The translations
 * are in the shared package (`messages.ts`).
 */
import type { NextFunction, Request, Response } from 'express';
import { LANGUAGES, translateMessage, type Language } from '@sm/shared';

/** The language the browser asked for, unless it is English (or unknown). */
export function requestLanguage(req: Request): Language | null {
  const asked = req.get('x-sm-language');
  return asked && asked !== 'en' && (LANGUAGES as readonly string[]).includes(asked) ? (asked as Language) : null;
}

/** Text fields of documents that hold a message. */
const TEXT_FIELDS = ['reverseBlock', 'voidBlock', 'message'];

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

function translateFields(item: Json, language: Language): Json {
  let out = item;
  for (const field of TEXT_FIELDS) {
    const value = item[field];
    if (typeof value === 'string') {
      const translated = translateMessage(value, language);
      if (translated !== value) out = { ...out, [field]: translated };
    }
  }
  return out;
}

export function translateBody(body: unknown, language: Language): unknown {
  if (Array.isArray(body)) return body.map((item) => (isObject(item) ? translateFields(item, language) : item));
  if (!isObject(body)) return body;
  const error = body.error;
  if (isObject(error)) {
    const details = isObject(error.details) ? error.details : null;
    const fields = details && isObject(details.fields) ? details.fields : null;
    return {
      ...body,
      error: {
        ...error,
        message: typeof error.message === 'string' ? translateMessage(error.message, language) : error.message,
        ...(details
          ? {
              details: {
                ...details,
                ...(fields ? { fields: Object.fromEntries(Object.entries(fields).map(([name, text]) => [name, typeof text === 'string' ? translateMessage(text, language) : text])) } : {}),
              },
            }
          : {}),
      },
    };
  }
  const translated = translateFields(body, language);
  // A list in a page of results ({ payments: [...] }, { requests: [...] }).
  return Object.fromEntries(
    Object.entries(translated).map(([key, value]) => [key, Array.isArray(value) ? value.map((item) => (isObject(item) ? translateFields(item, language) : item)) : value]),
  );
}

/** Translates every JSON answer to a browser that asked for another language than English. */
export function translateResponses(req: Request, res: Response, next: NextFunction): void {
  const language = requestLanguage(req);
  if (language) {
    const json = res.json.bind(res);
    res.json = (body: unknown) => json(translateBody(body, language));
  }
  next();
}
