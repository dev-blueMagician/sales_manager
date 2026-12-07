import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IMPORT_AMOUNT_LABELS, MESSAGE_TRANSLATIONS, translateMessage, type Language } from '@sm/shared';
import { createTestApp, setUpStore, type TestApp } from './testing';

/**
 * Every message the server (or a shared check) can show people, as the translation lists hold them: the English text
 * with {0}, {1}... for the parts filled in. Found in the code: the message arguments of the error helpers, field
 * messages, zod messages, `message:` properties, and texts returned by the services (why something can't be done).
 */
function messagesInCode(): Map<string, string> {
  const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (path.endsWith('.ts') && !/(\.test\.ts|testing\.ts|demo\.ts|migrations\.ts|\.d\.ts)$/.test(path)) files.push(path);
    }
  };
  walk(join(repo, 'packages/server/src'));
  walk(join(repo, 'packages/shared/src'));

  // The error helpers, and the services' own (fail: a row of an import, or a field).
  const MESSAGE_CALLS = new Set(['notFound', 'forbidden', 'conflict', 'invalid', 'fieldError', 'fail']);
  const ZOD_CALLS = new Set(['min', 'max', 'length', 'regex', 'refine', 'superRefine', 'nonempty', 'positive', 'int', 'nonnegative', 'email', 'url', 'gte', 'lte', 'gt', 'lt', 'multipleOf', 'finite', 'date', 'addIssue']);
  const found = new Map<string, string>();

  const templateOf = (node: ts.Node): string | null => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span, i) => `{${i}}${span.literal.text}`).join('');
    return null;
  };
  const texts = (node: ts.Node | undefined, out: string[] = []): string[] => {
    if (!node) return out;
    const text = templateOf(node);
    if (text !== null) out.push(text);
    else if (ts.isConditionalExpression(node)) [node.whenTrue, node.whenFalse].forEach((part) => texts(part, out));
    else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) [node.left, node.right].forEach((part) => texts(part, out));
    else if (ts.isParenthesizedExpression(node)) texts(node.expression, out);
    else if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) if (ts.isPropertyAssignment(prop) && prop.name.getText() === 'message') texts(prop.initializer, out);
    }
    return out;
  };
  const sentence = (text: string) => (/[A-Za-z]/.test(text) && /\s/.test(text.trim())) || /^[A-Z][a-z]+$/.test(text);

  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const add = (list: string[], node: ts.Node) => {
      for (const text of list.filter(sentence)) {
        if (!found.has(text)) found.set(text, `${relative(repo, file).replace(/\\/g, '/')}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      }
    };
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const callee = node.expression;
        const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
        const args = node.arguments ?? ts.factory.createNodeArray();
        if (ts.isNewExpression(node) && name === 'ApiError') add(texts(args[2]), node);
        else if (name === 'fieldError') add(texts(args[1]), node);
        else if (MESSAGE_CALLS.has(name) || ZOD_CALLS.has(name)) args.forEach((arg) => add(texts(arg), node));
      }
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'message') add(texts(node.initializer), node);
      if (ts.isReturnStatement(node) && node.expression && /[\\/]server[\\/]/.test(file)) {
        add(texts(node.expression).filter((text) => /^[A-Z]/.test(text) && / /.test(text) && !/\b(SELECT|FROM|WHERE|INSERT|UPDATE|JOIN)\b/.test(text)), node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** Messages that reach people without being written as one of the above. */
const OTHER_MESSAGES = [
  'That record', // notFound's default
  ...IMPORT_AMOUNT_LABELS,
  // zod's own messages, for input the browser doesn't check first
  'Invalid input',
  'Expected {0}, received {1}',
  'Invalid enum value. Expected {0}, received {1}',
  'String must contain at most {0} character(s)',
  'String must contain at least {0} character(s)',
  'Number must be greater than {0}',
  'Number must be greater than or equal to {0}',
  'Number must be less than {0}',
  'Number must be less than or equal to {0}',
  'Expected integer, received float',
  'Invalid date',
  'Array must contain at most {0} element(s)',
  'Array must contain at least {0} element(s)',
  'Invalid literal value, expected {0}',
  'Unrecognized key(s) in object: {0}',
];

const placeholders = (text: string) => [...text.matchAll(/\{\d+\}/g)].map((match) => match[0]).sort();

describe('messages in Chinese and Russian', () => {
  const inCode = messagesInCode();
  const wanted = new Set([...inCode.keys(), ...OTHER_MESSAGES]);

  it.each(['zh', 'ru'] as const)('has every message of the code in %s, with its parts', (language) => {
    const translations = MESSAGE_TRANSLATIONS[language]!;
    const missing = [...wanted].filter((message) => !(message in translations)).map((message) => `${message}  (${inCode.get(message) ?? 'listed in messages.test.ts'})`);
    expect(missing, 'add these to packages/shared/src/locales/' + language + '.json').toEqual([]);
    const unused = Object.keys(translations).filter((message) => !wanted.has(message));
    expect(unused, 'no longer in the code').toEqual([]);
    const lost = Object.entries(translations).filter(([english, text]) => placeholders(english).join() !== placeholders(text).join() || text.trim() === '');
    expect(lost.map(([english]) => english), 'parts lost or added').toEqual([]);
  });

  it('fills in the parts, translating those that are messages themselves', () => {
    const say = (message: string, language: Language) => translateMessage(message, language);
    for (const language of ['zh', 'ru'] as const) {
      const translations = MESSAGE_TRANSLATIONS[language]!;
      expect(say('Required', language)).toBe(translations.Required);
      // "That sale wasn't found." is "{0} wasn't found." with "That sale" in it.
      expect(say("That sale wasn't found.", language)).toBe(translations["{0} wasn't found."]!.replace('{0}', translations['That sale']!));
      expect(say('Only 3 left to return', language)).toBe(translations['Only {0} left to return']!.replace('{0}', '3'));
      expect(say('Something no list has', language)).toBe('Something no list has');
      expect(say('Required', 'en')).toBe('Required');
    }
  });
});

describe('the server speaks the browser language', () => {
  let t: TestApp;
  beforeEach(() => {
    t = createTestApp();
  });
  afterEach(() => t.close());

  it('translates error and field messages for a browser that asks for Chinese or Russian', async () => {
    const main = await setUpStore(t);
    const english = await main.post('/api/suppliers', { name: '' }).expect(400);
    expect(english.body.error.message).toBe('Some fields are not valid.');
    for (const language of ['zh', 'ru'] as const) {
      const translations = MESSAGE_TRANSLATIONS[language]!;
      const answer = await main.post('/api/suppliers', { name: '' }).set('X-SM-Language', language).expect(400);
      expect(answer.body.error.message).toBe(translations['Some fields are not valid.']);
      expect(Object.values(answer.body.error.details.fields as Record<string, string>)).toContain(translations.Required);
      const missing = await main.get('/api/purchases/999').set('X-SM-Language', language).expect(404);
      expect(missing.body.error.message).toBe(translateMessage("That purchase wasn't found.", language));
    }
    // Anything else is answered in English.
    expect((await main.get('/api/purchases/999').set('X-SM-Language', 'fr').expect(404)).body.error.message).toBe("That purchase wasn't found.");
  });
});
