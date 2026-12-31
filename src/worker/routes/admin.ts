import { Hono } from 'hono';
import { requireAdmin, type AppEnv } from '../auth/middleware';
import { categoryAdminRoutes } from './admin/categories';
import { operationAdminRoutes } from './admin/operations';
import { unitAdminRoutes } from './admin/units';

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', requireAdmin);

adminRoutes.route('/', unitAdminRoutes);
adminRoutes.route('/', categoryAdminRoutes);
adminRoutes.route('/', operationAdminRoutes);