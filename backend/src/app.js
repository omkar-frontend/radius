import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import { env, isProd } from './config/env.js';
import { errorHandler, notFound } from './middleware/error.js';
import profileRoutes from './routes/profile.routes.js';
import gymRoutes from './routes/gyms.routes.js';
import attendanceRoutes from './routes/attendance.routes.js';
import pushRoutes from './routes/push.routes.js';
import pauseRoutes from './routes/pauses.routes.js';
import exportRoutes from './routes/export.routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  // No cookies to carry: the browser sends its Supabase token in a header,
  // so a plain origin allowlist is all CORS needs.
  app.use(cors({ origin: env.frontendUrls }));
  app.use(express.json({ limit: '64kb' }));
  app.use(morgan(isProd ? 'combined' : 'dev'));

  app.get('/api/health', (_req, res) =>
    res.json({ ok: true, service: 'radius', schema: env.dbSchema, time: new Date().toISOString() }),
  );

  app.use('/api/profile', profileRoutes);
  app.use('/api/gyms', gymRoutes);
  app.use('/api/attendance', attendanceRoutes);
  app.use('/api/pauses', pauseRoutes);
  app.use('/api/push', pushRoutes);
  app.use('/api/export', exportRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
