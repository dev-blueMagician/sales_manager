/** Products, variants, photos, price history and e-shop commissions; and the stored images (FR-G1 to FR-G3, FR-G12). */
import { Router, type Request } from 'express';
import {
  addVariantsSchema,
  can,
  importSchema,
  createProductSchema,
  orderSchema,
  photoUploadSchema,
  productCommissionsSchema,
  eshopListingSchema,
  productQuerySchema,
  updateProductSchema,
  updateVariantSchema,
  type DataTopic,
  type Permission,
} from '@sm/shared';
import { idParam, notFound, parseInput } from '../errors';
import { actorOf, guard } from '../http/context';
import type { AppDeps } from '../http/deps';
import { writeAudit } from '../services/audit';
import { importProducts } from '../services/importer';
import { productListings, setListing } from '../services/eshopListings';
import {
  addPhoto,
  addVariants,
  assignBarcode,
  commissionPreview,
  createProduct,
  deletePhoto,
  deleteVariant,
  getProduct,
  listProducts,
  priceHistory,
  reorderPhotos,
  setProductCommissions,
  updateProduct,
  updateVariant,
} from '../services/products';

/** Costs, suppliers and commissions are for the Admin (FR-A3). */
const seesCosts = (req: Request) => can(req.ctx.user!.role, 'costs.view');

export function productRoutes(deps: AppDeps): Router {
  const { db, clock, events, images } = deps;
  const router = Router();
  const changed = (...topics: DataTopic[]) => events.broadcast({ type: 'data.changed', topics });

  router.get('/products', guard('products.view'), (req, res) => {
    res.json(listProducts(db, parseInput(productQuerySchema, req.query), seesCosts(req)));
  });

  router.get('/products/:id', guard('products.view'), (req, res) => {
    res.json(getProduct(db, idParam(req.params.id), seesCosts(req)));
  });

  router.post('/products', guard('products.edit'), (req, res) => {
    const input = parseInput(createProductSchema, req.body);
    const id = db.transaction(() => {
      const newId = createProduct(db, clock, actorOf(req), input);
      const product = getProduct(db, newId, true);
      writeAudit(db, clock, actorOf(req), 'product.added', {
        entity: 'product',
        entityId: newId,
        details: { code: product.code, title: input.title, costPrice: input.costPrice, sellingPrice: input.sellingPrice, variants: product.variants.length },
      });
      return newId;
    })();
    changed('products');
    res.status(201).json({ id });
  });

  router.put('/products/:id', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(updateProductSchema, req.body);
    db.transaction(() => {
      const before = updateProduct(db, clock, actorOf(req), id, input);
      const prices = { cost: [before.cost_price, input.costPrice], selling: [before.selling_price, input.sellingPrice], compareAt: [before.compare_at_price, input.compareAtPrice] };
      const priceChanged = Object.values(prices).some(([from, to]) => from !== to);
      writeAudit(db, clock, actorOf(req), 'product.changed', { entity: 'product', entityId: id, details: { code: input.code, title: input.title } });
      if (priceChanged) {
        writeAudit(db, clock, actorOf(req), 'product.price_changed', { entity: 'product', entityId: id, details: { code: input.code, ...prices } });
      }
    })();
    changed('products');
    res.json({ ok: true });
  });

  router.post('/products/:id/variants', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(addVariantsSchema, req.body);
    const added = db.transaction(() => {
      const count = addVariants(db, clock, actorOf(req), id, input);
      writeAudit(db, clock, actorOf(req), 'product.variants_added', { entity: 'product', entityId: id, details: { ...input, added: count } });
      return count;
    })();
    changed('products');
    res.json({ added });
  });

  router.patch('/variants/:id', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(updateVariantSchema, req.body);
    db.transaction(() => {
      const before = updateVariant(db, clock, actorOf(req), id, input);
      writeAudit(db, clock, actorOf(req), 'variant.changed', {
        entity: 'variant',
        entityId: id,
        details: { sku: before.sku, before: { barcode: before.barcode, sellingPrice: before.selling_price, costPrice: before.cost_price }, after: input },
      });
    })();
    changed('products');
    res.json({ ok: true });
  });

  router.post('/variants/:id/barcode', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const barcode = assignBarcode(db, id);
    writeAudit(db, clock, actorOf(req), 'variant.barcode_made', { entity: 'variant', entityId: id, details: { barcode } });
    changed('products');
    res.json({ barcode });
  });

  router.delete('/variants/:id', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    db.transaction(() => {
      const variant = deleteVariant(db, id);
      writeAudit(db, clock, actorOf(req), 'variant.removed', { entity: 'variant', entityId: id, details: { sku: variant.sku } });
    })();
    changed('products');
    res.json({ ok: true });
  });

  router.post('/products/:id/photos', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const upload = parseInput(photoUploadSchema, req.body);
    const photoId = db.transaction(() => {
      const newId = addPhoto(db, clock, actorOf(req), images, id, upload);
      writeAudit(db, clock, actorOf(req), 'product.photo_added', { entity: 'product', entityId: id, details: { photoId: newId } });
      return newId;
    })();
    changed('products');
    res.status(201).json({ id: photoId });
  });

  router.put('/products/:id/photos/order', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const { ids } = parseInput(orderSchema, req.body);
    reorderPhotos(db, id, ids);
    changed('products');
    res.json({ ok: true });
  });

  router.delete('/product-photos/:id', guard('products.edit'), (req, res) => {
    const photoId = idParam(req.params.id);
    db.transaction(() => {
      const productId = deletePhoto(db, images, photoId);
      writeAudit(db, clock, actorOf(req), 'product.photo_removed', { entity: 'product', entityId: productId, details: { photoId } });
    })();
    changed('products');
    res.json({ ok: true });
  });

  router.get('/products/:id/price-history', guard('costs.view'), (req, res) => {
    const id = idParam(req.params.id);
    getProduct(db, id, true);
    res.json(priceHistory(db, id));
  });

  router.put('/products/:id/commissions', guard('products.edit'), (req, res) => {
    const id = idParam(req.params.id);
    const input = parseInput(productCommissionsSchema, req.body);
    db.transaction(() => {
      setProductCommissions(db, id, input);
      writeAudit(db, clock, actorOf(req), 'product.commissions_changed', { entity: 'product', entityId: id, details: { rules: input.rules } });
    })();
    changed('products');
    res.json({ ok: true });
  });

  router.get('/products/:id/commission-preview', guard('products.edit'), (req, res) => {
    res.json(commissionPreview(db, idParam(req.params.id)));
  });

  // ---- Goods management on e-shops: where a product is listed, and its price there ----

  router.get('/products/:id/listings', guard('eshops.manage'), (req, res) => {
    res.json(productListings(db, idParam(req.params.id)));
  });

  router.put('/products/:id/listings/:eshopId', guard('eshops.manage'), (req, res) => {
    const id = idParam(req.params.id);
    const eshopId = idParam(req.params.eshopId);
    const input = parseInput(eshopListingSchema, req.body);
    db.transaction(() => {
      const result = setListing(db, clock, actorOf(req), id, eshopId, input);
      writeAudit(db, clock, actorOf(req), 'product.listing_changed', { entity: 'product', entityId: id, details: { eshopId, before: result.was, after: { listed: result.listed, price: result.price } } });
    })();
    changed('products', 'eshops');
    res.json({ ok: true });
  });

  /** Products and opening stock from a spreadsheet (FR-G13); a check run (dryRun) saves nothing. */
  router.post('/import/products', guard('products.edit'), (req, res) => {
    const input = parseInput(importSchema, req.body);
    const result = importProducts(db, clock, actorOf(req), input.rows, input.date, input.dryRun);
    if (result.saved) {
      writeAudit(db, clock, actorOf(req), 'products.imported', {
        details: { rows: input.rows.length, products: result.products, variants: result.variants, quantity: result.quantity, created: result.created },
      });
      changed('products', 'stock', 'lists', 'categories', 'size-scales');
    }
    res.json(result);
  });

  // ---- Stored images: each kind for those who may see its records ----

  router.get('/images/:kind/:file', (req, res, next) => {
    const kind = req.params.kind;
    const permissions: Record<string, Permission | undefined> = { products: 'products.view', customers: 'customers.edit', damage: 'damaged.report' };
    const permission = permissions[String(kind)];
    if (!permission) return next(notFound('That image'));
    return guard(permission)(req, res, next);
  });
  router.get('/images/:kind/:file', (req, res) => {
    const path = images.path(`${String(req.params.kind)}/${String(req.params.file)}`);
    if (!path) throw notFound('That image');
    // The names are random and never reused, so the browser may keep them; "private" keeps them out of shared caches.
    // The path was checked by ImageStore; dotfiles is allowed because development data lives in .data folders.
    res.sendFile(path, { dotfiles: 'allow', cacheControl: false, headers: { 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Type': 'image/jpeg' } });
  });

  return router;
}
