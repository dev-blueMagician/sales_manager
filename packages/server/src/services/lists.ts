/** Lists the Admin edits (section 12): brands, colours, reasons, expense categories, categories and size scales. */
import type {
  CategoryItem,
  categorySchema,
  ListItem,
  listItemSchema,
  SimpleList,
  SizeScale,
  sizeScaleSchema,
  updateCategorySchema,
  updateListItemSchema,
} from '@sm/shared';
import type { z } from 'zod';
import type { Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, invalid, notFound } from '../errors';
import type { Actor } from './audit';
import { bool, flag, isUniqueError, made, nextSortOrder, removeUnused, reorder, unique } from './records';

const TABLES: Record<SimpleList, string> = {
  brands: 'brands',
  colours: 'colours',
  'return-reasons': 'return_reasons',
  'damage-reasons': 'damage_reasons',
  'expense-categories': 'expense_categories',
};

interface ListRow {
  id: number;
  name: string;
  sort_order: number;
  active: number;
  code?: string;
  hex?: string | null;
}

function toItem(row: ListRow): ListItem {
  return {
    id: row.id,
    name: row.name,
    active: bool(row.active),
    sortOrder: row.sort_order,
    ...(row.code === undefined ? {} : { code: row.code, hex: row.hex ?? null }),
  };
}

function getItem(db: Db, list: SimpleList, id: number): ListRow {
  const row = db.prepare(`SELECT * FROM ${TABLES[list]} WHERE id = ?`).get(id) as ListRow | undefined;
  if (!row) throw notFound('That item');
  return row;
}

export function listItems(db: Db, list: SimpleList): ListItem[] {
  return (db.prepare(`SELECT * FROM ${TABLES[list]} ORDER BY sort_order, name`).all() as ListRow[]).map(toItem);
}

/** A short colour code for SKUs, from the name: "Navy blue" is NAV, then NAV2 if that is taken. */
function colourCode(db: Db, name: string): string {
  const base = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'C';
  const taken = (code: string) => Boolean(db.prepare('SELECT 1 FROM colours WHERE code = ?').get(code));
  if (!taken(base)) return base;
  for (let n = 2; ; n += 1) if (!taken(`${base}${n}`)) return `${base}${n}`;
}

export function addListItem(db: Db, clock: Clock, actor: Actor, list: SimpleList, input: z.infer<typeof listItemSchema>): number {
  const table = TABLES[list];
  return db.transaction(() => {
    const sortOrder = nextSortOrder(db, table);
    try {
      const result =
        list === 'colours'
          ? db
              .prepare('INSERT INTO colours (name, code, hex, sort_order, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?, ?)')
              .run(input.name, input.code ?? colourCode(db, input.name), input.hex ?? null, sortOrder, ...made(clock, actor))
          : db
              .prepare(`INSERT INTO ${table} (name, sort_order, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?)`)
              .run(input.name, sortOrder, ...made(clock, actor));
      return Number(result.lastInsertRowid);
    } catch (error) {
      if (isUniqueError(error)) throw duplicate(db, list, input);
      throw error;
    }
  })();
}

function duplicate(db: Db, list: SimpleList, input: { name?: string; code?: string }) {
  if (list === 'colours' && input.code && db.prepare('SELECT 1 FROM colours WHERE code = ?').get(input.code)) {
    return invalid('Some fields are not valid.', { fields: { code: 'Another colour has this code' } });
  }
  return invalid('Some fields are not valid.', { fields: { name: `"${input.name ?? ''}" is already in the list` } });
}

export function updateListItem(db: Db, list: SimpleList, id: number, input: z.infer<typeof updateListItemSchema>): ListRow {
  const row = getItem(db, list, id);
  try {
    if (list === 'colours') {
      db.prepare('UPDATE colours SET name = ?, code = ?, hex = ?, active = ? WHERE id = ?').run(
        input.name ?? row.name,
        input.code ?? row.code,
        input.hex === undefined ? row.hex : input.hex,
        input.active === undefined ? row.active : flag(input.active),
        id,
      );
    } else {
      db.prepare(`UPDATE ${TABLES[list]} SET name = ?, active = ? WHERE id = ?`).run(
        input.name ?? row.name,
        input.active === undefined ? row.active : flag(input.active),
        id,
      );
    }
  } catch (error) {
    if (isUniqueError(error)) throw duplicate(db, list, input);
    throw error;
  }
  return row;
}

export function deleteListItem(db: Db, list: SimpleList, id: number): ListRow {
  const row = getItem(db, list, id);
  removeUnused(db, `"${row.name}" has been used, so it can only be switched off.`, () => {
    db.prepare(`DELETE FROM ${TABLES[list]} WHERE id = ?`).run(id);
  });
  return row;
}

export function reorderList(db: Db, list: SimpleList, ids: readonly number[]): void {
  reorder(db, TABLES[list], ids);
}

// ---- Categories: two levels, such as Women > Dresses (FR-G1) ----

interface CategoryRow {
  id: number;
  parent_id: number | null;
  name: string;
  sort_order: number;
  active: number;
}

function getCategory(db: Db, id: number): CategoryRow | undefined {
  return db.prepare('SELECT id, parent_id, name, sort_order, active FROM categories WHERE id = ?').get(id) as CategoryRow | undefined;
}

/** Top-level categories first, each followed by its subcategories. */
export function listCategories(db: Db): CategoryItem[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.parent_id, c.name, c.sort_order, c.active
       FROM categories c LEFT JOIN categories p ON p.id = c.parent_id
       ORDER BY ifnull(p.sort_order, c.sort_order), ifnull(p.id, c.id), c.parent_id IS NOT NULL, c.sort_order, c.name`,
    )
    .all() as CategoryRow[];
  return rows.map((row) => ({ id: row.id, parentId: row.parent_id, name: row.name, active: bool(row.active), sortOrder: row.sort_order }));
}

/** The category's name with its parent's, such as "Women > Dresses". */
export function categoryPath(db: Db, id: number | null): string | null {
  if (id === null) return null;
  const row = db
    .prepare('SELECT c.name, p.name AS parent FROM categories c LEFT JOIN categories p ON p.id = c.parent_id WHERE c.id = ?')
    .get(id) as { name: string; parent: string | null } | undefined;
  if (!row) return null;
  return row.parent ? `${row.parent} > ${row.name}` : row.name;
}

function checkParent(db: Db, parentId: number | null, selfId?: number): void {
  if (parentId === null) return;
  const parent = getCategory(db, parentId);
  const fail = (message: string) => invalid('Some fields are not valid.', { fields: { parentId: message } });
  if (!parent) throw fail('No such category');
  if (parent.id === selfId) throw fail("A category can't be inside itself");
  if (parent.parent_id !== null) throw fail('Categories have two levels: pick a top-level category');
  if (selfId !== undefined && db.prepare('SELECT 1 FROM categories WHERE parent_id = ?').get(selfId)) {
    throw fail('This category has subcategories, so it must stay at the top level');
  }
}

const categoryExists = (name: string) => invalid('Some fields are not valid.', { fields: { name: `"${name}" is already there` } });

export function addCategory(db: Db, clock: Clock, actor: Actor, input: z.infer<typeof categorySchema>): number {
  checkParent(db, input.parentId);
  try {
    const result = db
      .prepare('INSERT INTO categories (parent_id, name, sort_order, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?)')
      .run(input.parentId, input.name, nextSortOrder(db, 'categories', 'parent_id IS ?', [input.parentId]), ...made(clock, actor));
    return Number(result.lastInsertRowid);
  } catch (error) {
    if (isUniqueError(error)) throw categoryExists(input.name);
    throw error;
  }
}

export function updateCategory(db: Db, id: number, input: z.infer<typeof updateCategorySchema>): CategoryRow {
  const row = getCategory(db, id);
  if (!row) throw notFound('That category');
  const parentId = input.parentId === undefined ? row.parent_id : input.parentId;
  if (input.parentId !== undefined) checkParent(db, parentId, id);
  try {
    db.prepare('UPDATE categories SET name = ?, parent_id = ?, active = ? WHERE id = ?').run(
      input.name ?? row.name,
      parentId,
      input.active === undefined ? row.active : flag(input.active),
      id,
    );
  } catch (error) {
    if (isUniqueError(error)) throw categoryExists(input.name ?? row.name);
    throw error;
  }
  return row;
}

export function deleteCategory(db: Db, id: number): CategoryRow {
  const row = getCategory(db, id);
  if (!row) throw notFound('That category');
  if (db.prepare('SELECT 1 FROM categories WHERE parent_id = ?').get(id)) throw conflict('Remove or move its subcategories first.');
  removeUnused(db, `"${row.name}" has been used, so it can only be switched off.`, () => {
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  });
  return row;
}

export function reorderCategories(db: Db, ids: readonly number[]): void {
  reorder(db, 'categories', ids);
}

// ---- Size scales (FR-G2) ----

export function listSizeScales(db: Db): SizeScale[] {
  const scales = db.prepare('SELECT id, name, sort_order, active FROM size_scales ORDER BY sort_order, name').all() as ListRow[];
  const sizes = db.prepare('SELECT id, scale_id, name, sort_order, active FROM sizes ORDER BY sort_order, id').all() as Array<
    ListRow & { scale_id: number }
  >;
  return scales.map((scale) => ({
    id: scale.id,
    name: scale.name,
    active: bool(scale.active),
    sortOrder: scale.sort_order,
    sizes: sizes
      .filter((size) => size.scale_id === scale.id)
      .map((size) => ({ id: size.id, name: size.name, active: bool(size.active), sortOrder: size.sort_order })),
  }));
}

type ScaleInput = z.infer<typeof sizeScaleSchema>;

function checkSizeNames(input: ScaleInput): void {
  const seen = new Set<string>();
  input.sizes.forEach((size, index) => {
    const key = size.name.toLowerCase();
    if (seen.has(key)) throw invalid('Some fields are not valid.', { fields: { [`sizes.${index}.name`]: `"${size.name}" is there twice` } });
    seen.add(key);
  });
}

export function createSizeScale(db: Db, clock: Clock, actor: Actor, input: ScaleInput): number {
  checkSizeNames(input);
  return db.transaction(() => {
    const result = unique(`There is already a size scale called ${input.name}.`, () =>
      db
        .prepare('INSERT INTO size_scales (name, sort_order, active, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?)')
        .run(input.name, nextSortOrder(db, 'size_scales'), flag(input.active), ...made(clock, actor)),
    );
    const scaleId = Number(result.lastInsertRowid);
    const insert = db.prepare(
      'INSERT INTO sizes (scale_id, name, sort_order, active, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    input.sizes.forEach((size, index) => insert.run(scaleId, size.name, index + 1, flag(size.active), ...made(clock, actor)));
    return scaleId;
  })();
}

/**
 * Saves a whole scale: renames, new sizes and the order. A size left out is removed if no product uses it; a used
 * one must be switched off instead.
 */
export function saveSizeScale(db: Db, clock: Clock, actor: Actor, id: number, input: ScaleInput): void {
  checkSizeNames(input);
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM size_scales WHERE id = ?').get(id)) throw notFound('That size scale');
    unique(`There is already a size scale called ${input.name}.`, () =>
      db.prepare('UPDATE size_scales SET name = ?, active = ? WHERE id = ?').run(input.name, flag(input.active), id),
    );
    const existing = db.prepare('SELECT id, name FROM sizes WHERE scale_id = ?').all(id) as Array<{ id: number; name: string }>;
    const kept = new Set(input.sizes.map((size) => size.id).filter((sizeId): sizeId is number => sizeId !== undefined));
    for (const size of input.sizes) {
      if (size.id !== undefined && !existing.some((row) => row.id === size.id)) throw invalid('A size belongs to another scale.');
    }
    // Removed sizes go first, and kept ones get temporary names, so names can be swapped or reused in one save.
    for (const size of existing.filter((row) => !kept.has(row.id))) {
      removeUnused(db, `Size ${size.name} is used by products, so switch it off instead of removing it.`, () => {
        db.prepare('DELETE FROM sizes WHERE id = ?').run(size.id);
      });
    }
    db.prepare("UPDATE sizes SET name = '~' || id WHERE scale_id = ?").run(id);
    const update = db.prepare('UPDATE sizes SET name = ?, sort_order = ?, active = ? WHERE id = ?');
    const insert = db.prepare(
      'INSERT INTO sizes (scale_id, name, sort_order, active, created_at, created_by, created_device) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    input.sizes.forEach((size, index) => {
      if (size.id === undefined) insert.run(id, size.name, index + 1, flag(size.active), ...made(clock, actor));
      else update.run(size.name, index + 1, flag(size.active), size.id);
    });
  })();
}

export function deleteSizeScale(db: Db, id: number): string {
  const row = db.prepare('SELECT name FROM size_scales WHERE id = ?').get(id) as { name: string } | undefined;
  if (!row) throw notFound('That size scale');
  removeUnused(db, `${row.name} is used by products, so it can only be switched off.`, () => {
    db.prepare('DELETE FROM sizes WHERE scale_id = ?').run(id);
    db.prepare('DELETE FROM size_scales WHERE id = ?').run(id);
  });
  return row.name;
}

export function reorderSizeScales(db: Db, ids: readonly number[]): void {
  reorder(db, 'size_scales', ids);
}
