import { getDatabase } from '@netlify/database';
import { getContext, onShutdown } from '@netlify/server';
import serverModule from '../../server.js';

globalThis.__BTALK_WAIT_UNTIL__ = (promise) => {
  try {
    const ctx = getContext();
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(Promise.resolve(promise).catch(() => {}));
      return true;
    }
  } catch (_) {}
  Promise.resolve(promise).catch(() => {});
  return false;
};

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
