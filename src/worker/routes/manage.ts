import { Hono } from 'hono';
import { requireLeader, type AppEnv } from '../auth/middleware';
import { manageEventRoutes } from './manage/events';
import { leaderRoutes } from './manage/leaders';
import { overviewRoutes } from './manage/overview';
import { registrationRoutes } from './manage/registrations';

export const manageRoutes = new Hono<AppEnv>();
manageRoutes.use('*', requireLeader);

manageRoutes.route('/', overviewRoutes);
manageRoutes.route('/', manageEventRoutes);
manageRoutes.route('/', registrationRoutes);
manageRoutes.route('/', leaderRoutes);