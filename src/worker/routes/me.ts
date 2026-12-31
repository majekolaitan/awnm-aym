import { Hono } from 'hono';
import type { AppEnv } from '../auth/middleware';
import { activityRoutes } from './me/activity';
import { profileRoutes } from './me/profile';
import { subscriptionRoutes } from './me/subscriptions';

export const meRoutes = new Hono<AppEnv>();

meRoutes.route('/', profileRoutes);
meRoutes.route('/', activityRoutes);
meRoutes.route('/', subscriptionRoutes);