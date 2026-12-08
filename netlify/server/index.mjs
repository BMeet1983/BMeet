import serverModule from '../../server.js';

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
