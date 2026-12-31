import { Hono } from 'hono';
import type { AppEnv } from '../auth/middleware';
import { ticketActionRoutes } from './tickets/actions';
import { ticketLookupRoutes } from './tickets/lookup';

export const ticketRoutes = new Hono<AppEnv>();

ticketRoutes.route('/', ticketLookupRoutes);
ticketRoutes.route('/', ticketActionRoutes);