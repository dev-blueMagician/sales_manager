/** The lists of section 12: brands, colours, reasons, expense categories, categories and size scales. */
import { Router, type Request } from 'express';
import {
  categorySchema,
  listItemSchema,
  orderSchema,
  SIMPLE_LISTS,
  sizeScaleSchema,
  updateCategorySchema,
  updateListItemSchema,
  type DataTopic,
  type SimpleList,
} from '@sm/shared';
import { idParam, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import {
  addCategory,
  addListItem,
  createSizeScale,
  deleteCategory,
  deleteListItem,
  deleteSizeScale,
  listCategories,
  listItems,
  listSizeScales,
  reorderCategories,
  reorderList,
  reorderSizeScales,
  saveSizeScale,
  updateCategory,
  updateListItem,
} from '../services/lists';

function listParam(value: unknown): SimpleList {
  if (typeof value === 'string' && (SIMPLE_LISTS as readonly string[]).includes(value)) return value as SimpleList;
  throw notFound('That list');
}

export function listRoutes(deps: AppDeps): Router {
  const { db, clock, events } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });
  const audited = <T>(req: Request, action: string, entity: string, entityId: string | number, details: Record<string, unknown>, change: () => T): T =>
    db.transaction(() => {
      const result = change();
      writeAudit(db, clock, actorOf(req), action, { entity, entityId, details });
      return result;
    })();

  // ---- Simple lists ----

  router.get('/lists/:list', guard(), (req, res) => {
    res.json(listItems(db, listParam(req.params.list)));
  });

  router.post('/lists/:list', guard('settings.manage'), (req, res) => {
    const list = listParam(req.params.list);
    const input = parseInput(listItemSchema, req.body);
    const id = db.transaction(() => {
      const newId = addListItem(db, clock, actorOf(req), list, input);
      writeAudit(db, clock, actorOf(req), 'list.added', { entity: list, entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('lists');
    res.status(201).json({ id });
  });

  router.put('/lists/:list/order', guard('settings.manage'), (req, res) => {
    const list = listParam(req.params.list);
    const { ids } = parseInput(orderSchema, req.body);
    reorderList(db, list, ids);
    changed('lists');
    res.json({ ok: true });
  });

  router.patch('/lists/:list/:id', guard('settings.manage'), (req, res) => {
    const list = listParam(req.params.list);
    const id = idParam(req.params.id);
    const input = parseInput(updateListItemSchema, req.body);
    audited(req, 'list.changed', list, id, { ...input }, () => updateListItem(db, list, id, input));
    changed('lists', 'products');
    res.json({ ok: true });
  });

  router.delete('/lists/:list/:id', guard('settings.manage'), (req, res) => {
    const list = listParam(req.params.list);
    const id = idParam(req.params.id);
    db.transaction(() => {
      const row = deleteListItem(db, list, id);
      writeAudit(db, clock, actorOf(req), 'list.removed', { entity: list, entityId: id, details: { name: row.name } });
    })();
    changed('lists');
    res.json({ ok: true });
  });

  // ---- Categories ----

  router.get('/categories', guard(), (_req, res) => {
    res.json(listCategories(db));
  });

  router.post('/categories', guard('settings.manage'), (req, res) => {
    const input = parseInput(categorySchema, req.body);
    const id = db.transaction(() => {
      const newId = addCategory(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'category.added', { entity: 'category', entityId: newId, details: { ...input } });
      return newId;
    })();
    changed('categories');
    res.status(201).json({ id });
  });

  router.put('/categories/order', guard('settings.manage'), (req, res) => {
    const { ids } = parseInput(orderSchema, req.body);
    reorderCategories(db, ids);
    changed('categories');
    res.json({ ok: true });
  });

  router.patch('/categories/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(updateCategorySchema, req.body);
    audited(req, 'category.changed', 'category', id, { ...input }, () => updateCategory(db, id, input));
    changed('categories', 'products');
    res.json({ ok: true });
  });

  router.delete('/categories/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      const row = deleteCategory(db, id);
      writeAudit(db, clock, actorOf(req), 'category.removed', { entity: 'category', entityId: id, details: { name: row.name } });
    })();
    changed('categories');
    res.json({ ok: true });
  });

  // ---- Size scales ----

  router.get('/size-scales', guard(), (_req, res) => {
    res.json(listSizeScales(db));
  });

  router.post('/size-scales', guard('settings.manage'), (req, res) => {
    const input = parseInput(sizeScaleSchema, req.body);
    const id = db.transaction(() => {
      const newId = createSizeScale(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'size_scale.added', { entity: 'size_scale', entityId: newId, details: { name: input.name } });
      return newId;
    })();
    changed('size-scales');
    res.status(201).json({ id });
  });

  router.put('/size-scales/order', guard('settings.manage'), (req, res) => {
    const { ids } = parseInput(orderSchema, req.body);
    reorderSizeScales(db, ids);
    changed('size-scales');
    res.json({ ok: true });
  });

  router.put('/size-scales/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(sizeScaleSchema, req.body);
    const details = { name: input.name, sizes: input.sizes.map((size) => size.name) };
    audited(req, 'size_scale.changed', 'size_scale', id, details, () => saveSizeScale(db, clock, actorOf(req), id, input));
    changed('size-scales', 'products');
    res.json({ ok: true });
  });

  router.delete('/size-scales/:id', guard('settings.manage'), (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      const name = deleteSizeScale(db, id);
      writeAudit(db, clock, actorOf(req), 'size_scale.removed', { entity: 'size_scale', entityId: id, details: { name } });
    })();
    changed('size-scales');
    res.json({ ok: true });
  });

  return router;
}
