/**
 * Customers (FR-K1, FR-K2, FR-K5). The audit log is kept for good, so it records which fields changed but never the
 * customer's personal data itself; erasing a customer then leaves nothing personal behind.
 */
import { Router } from 'express';
import { customerQuerySchema, customerSchema, photoUploadSchema, type CustomerInput } from '@sm/shared';
import { idParam, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import {
  createCustomer,
  deleteCustomerPhoto,
  eraseCustomer,
  getCustomer,
  listCustomers,
  setCustomerPhoto,
  updateCustomer,
} from '../services/customers';

const FIELDS: Array<[keyof CustomerInput, string]> = [
  ['name', 'name'],
  ['phone', 'phone'],
  ['email', 'email'],
  ['address', 'address'],
  ['job', 'job'],
  ['social', 'social'],
  ['gender', 'gender'],
  ['birthday', 'birthday'],
  ['heightCm', 'heightCm'],
  ['weightKg', 'weightKg'],
  ['preferredSizes', 'preferredSizes'],
  ['notes', 'notes'],
  ['photoConsent', 'photoConsent'],
];

export function customerRoutes(deps: AppDeps): Router {
  const { db, clock, events, images } = deps;
  const router = Router();
  const changed = () => events.broadcast({ type: 'data.changed', topics: ['customers'] });

  router.get('/customers', guard('customers.edit'), (req, res) => {
    res.json(listCustomers(db, parseInput(customerQuerySchema, req.query)));
  });

  router.get('/customers/:id', guard('customers.edit'), (req, res) => {
    res.json(getCustomer(db, idParam(req.params.id)));
  });

  router.post('/customers', guard('customers.edit'), (req, res) => {
    const input = parseInput(customerSchema, req.body);
    const id = db.transaction(() => {
      const newId = createCustomer(db, clock, actorOf(req), input);
      writeAudit(db, clock, actorOf(req), 'customer.added', { entity: 'customer', entityId: newId });
      return newId;
    })();
    changed();
    res.status(201).json({ id });
  });

  router.put('/customers/:id', guard('customers.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(customerSchema, req.body);
    const before = getCustomer(db, id);
    const fields = FIELDS.filter(([key]) => JSON.stringify(before[key as keyof typeof before] ?? null) !== JSON.stringify(input[key])).map(
      ([, name]) => name,
    );
    if (JSON.stringify(before.tags) !== JSON.stringify(input.tags)) fields.push('tags');
    const { removedFiles } = db.transaction(() => {
      const result = updateCustomer(db, clock, actorOf(req), id, input);
      writeAudit(db, clock, actorOf(req), 'customer.changed', { entity: 'customer', entityId: id, details: { fields } });
      return result;
    })();
    images.remove(...removedFiles);
    changed();
    res.json({ ok: true });
  });

  router.post('/customers/:id/photo', guard('customers.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const upload = parseInput(photoUploadSchema, req.body);
    setCustomerPhoto(db, clock, images, id, upload);
    writeAudit(db, clock, actorOf(req), 'customer.photo_set', { entity: 'customer', entityId: id });
    changed();
    res.json({ ok: true });
  });

  router.delete('/customers/:id/photo', guard('customers.edit'), (req, res) => {
    const id = idParam(req.params.id);
    deleteCustomerPhoto(db, clock, images, id);
    writeAudit(db, clock, actorOf(req), 'customer.photo_removed', { entity: 'customer', entityId: id });
    changed();
    res.json({ ok: true });
  });

  router.post('/customers/:id/erase', guard('customers.erase'), (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      eraseCustomer(db, clock, actorOf(req), images, id);
      writeAudit(db, clock, actorOf(req), 'customer.erased', { entity: 'customer', entityId: id });
    })();
    changed();
    res.json({ ok: true });
  });

  return router;
}
