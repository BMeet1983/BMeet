import { getDatabase } from '@netlify/database';
import { onShutdown } from '@netlify/server';
import serverModule from '../../server.js';

if (process.env.NETLIFY_DB_URL) {
  try {
    const db = getDatabase();
    await serverModule.btalk.store.attachPostgres(db);
  } catch (err) {
    console.error('[NetlifyServer] Failed to connect Netlify Database:', err?.message || err);
  }
}

onShutdown(async ({ drained }) => {
  await drained;
  try {
    await serverModule.btalk.store.flushPostgres();
  } catch (err) {
    console.error('[NetlifyServer] Shutdown DB flush error:', err?.message || err);
  }
});

export const config = {
  path: [
    '/health',
    '/api/*',
    '/download/*',
    '/get-btalk',
    '/get-bmeet'
  ],
  includedFiles: [
    '../../server.js',
    '../../src/**',
    '../../android/app/build.gradle'
  ]
};

export default serverModule.server;
