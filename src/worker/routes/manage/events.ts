import { Hono } from 'hono';
import type { AppEnv } from '../../auth/middleware';
import { eventCrudRoutes } from './events/crud';
import { eventSeriesRoutes } from './events/series';

export const manageEventRoutes = new Hono<AppEnv>();

manageEventRoutes.route('/', eventCrudRoutes);
manageEventRoutes.route('/', eventSeriesRoutes);