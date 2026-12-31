import { Hono } from 'hono';
import type { AppEnv } from '../../auth/middleware';
import { registrationActionRoutes } from './registrations/actions';
import { registrationViewRoutes } from './registrations/views';

export const registrationRoutes = new Hono<AppEnv>();

registrationRoutes.route('/', registrationViewRoutes);
registrationRoutes.route('/', registrationActionRoutes);