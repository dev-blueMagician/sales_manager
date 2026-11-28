/** Customers, their measurements and photo, and erasing personal data on request (FR-K1, FR-K2, FR-K5). */
import {
  phoneDigits,
  type CustomerDetail,
  type CustomerInput,
  type CustomerListResponse,
  type CustomerSummary,
  type Gender,
  type Measurement,
} from '@sm/shared';
import { isoUtc, type Clock } from '../clock';
import type { Db } from '../db/database';
import { conflict, notFound } from '../errors';
import type { Actor } from './audit';
import { imageUrl, type ImageStore } from './images';
import { bool, flag, likeText, made, parseTags } from './records';

interface CustomerRow {
  id: number;
  name: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  job: string | null;
  social: string | null;
  gender: Gender | null;
  birthday: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  preferred_sizes: string | null;
  notes: string | null;
  tags: string;
  photo: string | null;
  photo_thumb: string | null;
  photo_consent: number;
  erased_at: string | null;
  created_at: string;
}

function row(db: Db, id: number): CustomerRow {
  const found = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as CustomerRow | undefined;
  if (!found) throw notFound('That customer');
  return found;
}

function toSummary(customer: CustomerRow): CustomerSummary {
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    heightCm: customer.height_cm,
    weightKg: customer.weight_kg,
    tags: parseTags(customer.tags),
    thumbUrl: imageUrl(customer.photo_thumb),
    erased: customer.erased_at !== null,
  };
}

/** Search as you type (NFR-5): by any part of the phone number's digits, or of the name. */
export function listCustomers(db: Db, query: { search?: string; page: number; pageSize: number }): CustomerListResponse {
  const where = ['erased_at IS NULL'];
  const params: unknown[] = [];
  if (query.search) {
    const digits = phoneDigits(query.search);
    const byName = "name LIKE ? ESCAPE '\\'";
    if (digits.length >= 3) {
      where.push(`(${byName} OR phone_digits LIKE ?)`);
      params.push(likeText(query.search), `%${digits}%`);
    } else {
      where.push(byName);
      params.push(likeText(query.search));
    }
  }
  const clause = `WHERE ${where.join(' AND ')}`;
  const total = (db.prepare(`SELECT count(*) AS n FROM customers ${clause}`).get(...params) as { n: number }).n;
  const rows = db
    .prepare(`SELECT * FROM customers ${clause} ORDER BY name IS NULL, name COLLATE NOCASE, id LIMIT ? OFFSET ?`)
    .all(...params, query.pageSize, (query.page - 1) * query.pageSize) as CustomerRow[];
  return { total, customers: rows.map(toSummary) };
}

export function getCustomer(db: Db, id: number): CustomerDetail {
  const customer = row(db, id);
  const measurements = db
    .prepare('SELECT height_cm, weight_kg, source, created_at FROM customer_measurements WHERE customer_id = ? ORDER BY id DESC LIMIT 50')
    .all(id) as Array<{ height_cm: number | null; weight_kg: number | null; source: Measurement['source']; created_at: string }>;
  return {
    ...toSummary(customer),
    email: customer.email,
    address: customer.address,
    job: customer.job,
    social: customer.social,
    gender: customer.gender,
    birthday: customer.birthday,
    preferredSizes: customer.preferred_sizes,
    notes: customer.notes,
    photoUrl: imageUrl(customer.photo),
    photoConsent: bool(customer.photo_consent),
    createdAt: customer.created_at,
    measurements: measurements.map((m) => ({ heightCm: m.height_cm, weightKg: m.weight_kg, measuredAt: m.created_at, source: m.source })),
  };
}

function values(input: CustomerInput): unknown[] {
  return [
    input.name,
    input.phone,
    input.phone ? phoneDigits(input.phone) : null,
    input.email,
    input.address,
    input.job,
    input.social,
    input.gender,
    input.birthday,
    input.heightCm,
    input.weightKg,
    input.preferredSizes,
    input.notes,
    JSON.stringify(input.tags),
    flag(input.photoConsent),
  ];
}

/** Keeps the old values when height or weight change, as the measurement history (FR-K2). */
function recordMeasurement(db: Db, clock: Clock, actor: Actor, customerId: number, input: { heightCm: number | null; weightKg: number | null }): void {
  db.prepare(
    `INSERT INTO customer_measurements (customer_id, height_cm, weight_kg, source, created_at, created_by, created_device)
     VALUES (?, ?, ?, 'profile', ?, ?, ?)`,
  ).run(customerId, input.heightCm, input.weightKg, ...made(clock, actor));
}

export function createCustomer(db: Db, clock: Clock, actor: Actor, input: CustomerInput): number {
  return db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO customers (name, phone, phone_digits, email, address, job, social, gender, birthday, height_cm, weight_kg,
           preferred_sizes, notes, tags, photo_consent, created_at, created_by, created_device)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...values(input), ...made(clock, actor));
    const id = Number(result.lastInsertRowid);
    if (input.heightCm !== null || input.weightKg !== null) recordMeasurement(db, clock, actor, id, input);
    return id;
  })();
}

/** Saves the profile. Withdrawing consent removes the photo (FR-K5). Returns the files to delete. */
export function updateCustomer(db: Db, clock: Clock, actor: Actor, id: number, input: CustomerInput): { removedFiles: string[] } {
  const before = row(db, id);
  if (before.erased_at) throw conflict("This customer's data has been erased.");
  const dropPhoto = !input.photoConsent && before.photo !== null;
  db.transaction(() => {
    db.prepare(
      `UPDATE customers SET name = ?, phone = ?, phone_digits = ?, email = ?, address = ?, job = ?, social = ?, gender = ?,
         birthday = ?, height_cm = ?, weight_kg = ?, preferred_sizes = ?, notes = ?, tags = ?, photo_consent = ?, updated_at = ?
         ${dropPhoto ? ', photo = NULL, photo_thumb = NULL' : ''}
       WHERE id = ?`,
    ).run(...values(input), isoUtc(clock.now()), id);
    if (input.heightCm !== before.height_cm || input.weightKg !== before.weight_kg) recordMeasurement(db, clock, actor, id, input);
  })();
  return { removedFiles: dropPhoto ? [before.photo!, before.photo_thumb!] : [] };
}

export function setCustomerPhoto(db: Db, clock: Clock, images: ImageStore, id: number, upload: { image: string; thumbnail: string }): void {
  const before = row(db, id);
  if (before.erased_at) throw conflict("This customer's data has been erased.");
  if (before.photo_consent !== 1) throw conflict('Tick "Customer agreed to the photo" and save first.');
  const saved = images.save('customers', upload.image, upload.thumbnail);
  try {
    db.prepare('UPDATE customers SET photo = ?, photo_thumb = ?, updated_at = ? WHERE id = ?').run(saved.file, saved.thumb, isoUtc(clock.now()), id);
  } catch (error) {
    images.remove(saved.file, saved.thumb);
    throw error;
  }
  images.remove(before.photo, before.photo_thumb);
}

export function deleteCustomerPhoto(db: Db, clock: Clock, images: ImageStore, id: number): void {
  const before = row(db, id);
  db.prepare('UPDATE customers SET photo = NULL, photo_thumb = NULL, updated_at = ? WHERE id = ?').run(isoUtc(clock.now()), id);
  images.remove(before.photo, before.photo_thumb);
}

/**
 * Erases a customer's personal data on request (FR-K5): name, contacts, photo, measurements and notes. The record
 * stays, without them, so past sales keep counting in the statistics.
 */
export function eraseCustomer(db: Db, clock: Clock, actor: Actor, images: ImageStore, id: number): void {
  const before = row(db, id);
  if (before.erased_at) throw conflict("This customer's data has already been erased.");
  db.transaction(() => {
    db.prepare(
      `UPDATE customers SET name = NULL, phone = NULL, phone_digits = NULL, email = NULL, address = NULL, job = NULL, social = NULL,
         gender = NULL, birthday = NULL, height_cm = NULL, weight_kg = NULL, preferred_sizes = NULL, notes = NULL, tags = '[]',
         photo = NULL, photo_thumb = NULL, photo_consent = 0, erased_at = ?, erased_by = ?, updated_at = ?
       WHERE id = ?`,
    ).run(isoUtc(clock.now()), actor.userId, isoUtc(clock.now()), id);
    db.prepare('DELETE FROM customer_measurements WHERE customer_id = ?').run(id);
  })();
  images.remove(before.photo, before.photo_thumb);
}
