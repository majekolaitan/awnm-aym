import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/worker/db/schema/index.ts',
  out: './migrations',
  dialect: 'sqlite',
});