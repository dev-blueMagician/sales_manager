/** The Express app: API routes under /api, and the built React app at / in production. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { ApiErrorBody } from '@sm/shared';
import { ApiError } from './errors';
import { activityTracker, deviceContext, licenceGate, sessionContext } from './http/context';
import type { AppDeps } from './http/deps';
import { translateResponses } from './http/messages';
import { csrfCheck, privateNetworkOnly, securityHeaders } from './http/security';
import { accountRoutes } from './routes/accounts';
import { backupRoutes } from './routes/backups';
import { trainingRoutes } from './routes/training';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { buyingRoutes } from './routes/buying';
import { consignmentRoutes } from './routes/consignment';
import { expenseRoutes } from './routes/expenses';
import { reportRoutes } from './routes/reports';
import { customerRoutes } from './routes/customers';
import { listRoutes } from './routes/lists';
import { moneyRoutes } from './routes/money';
import { partnerRoutes } from './routes/partners';
import { productRoutes } from './routes/products';
import { sellingRoutes } from './routes/selling';
import { stockRoutes } from './routes/stock';
import { systemRoutes } from './routes/system';

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.set('etag', false);

  app.use(privateNetworkOnly);
  app.use(securityHeaders);
  app.use(translateResponses);

  const api = express.Router();
  // While a restore replaces the data (a second or two), nothing else may read or write it.
  api.use((_req, _res, next) => {
    if (deps.backups?.restoring) return next(new ApiError(503, 'RESTORING', 'A backup is being restored. Try again in a minute.'));
    next();
  });
  // Photos come as JSON with base64 images, already shrunk by the browser (FR-G12), and imports can be long; the rest is small.
  api.use(['/products/:id/photos', '/customers/:id/photo', '/damage-reports/:id/photo', '/import/products'], express.json({ limit: '15mb' }));
  api.use(express.json({ limit: '1mb' }));
  api.use(cookieParser());
  api.use(csrfCheck);
  api.use(deviceContext(deps));
  api.use(sessionContext(deps));
  api.use(licenceGate(deps));
  api.use(activityTracker(deps));
  api.use(systemRoutes(deps));
  api.use(authRoutes(deps));
  api.use(accountRoutes(deps));
  api.use(adminRoutes(deps));
  api.use(moneyRoutes(deps));
  api.use(listRoutes(deps));
  api.use(partnerRoutes(deps));
  api.use(productRoutes(deps));
  api.use(customerRoutes(deps));
  api.use(stockRoutes(deps));
  api.use(buyingRoutes(deps));
  api.use(sellingRoutes(deps));
  api.use(consignmentRoutes(deps));
  api.use(expenseRoutes(deps));
  api.use(reportRoutes(deps));
  api.use(backupRoutes(deps));
  api.use(trainingRoutes(deps));
  api.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'There is no such API call.')));
  app.use('/api', api);

  const webDir = deps.webDir;
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    app.use(
      express.static(webDir, {
        index: false,
        setHeaders: (res, path) => {
          // Built assets have content hashes in their names, so they can be cached for good.
          res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    // Every other page is the React app, which does its own routing.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(webDir, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}

const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  const send = (status: number, body: ApiErrorBody) => res.status(status).json(body);
  if (error instanceof ApiError) {
    return send(error.status, { error: { code: error.code, message: error.message, details: error.details } });
  }
  const type = (error as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') return send(400, { error: { code: 'VALIDATION', message: 'The request was not valid JSON.' } });
  if (type === 'entity.too.large') return send(413, { error: { code: 'VALIDATION', message: 'The request is too large.' } });
  console.error(error);
  send(500, { error: { code: 'INTERNAL', message: 'Something went wrong on the server. Nothing was saved.' } });
};
