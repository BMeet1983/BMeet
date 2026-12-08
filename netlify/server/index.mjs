import serverModule from '../../server.js';

export const config = {
  path: [
    '/health',
    '/api/*',
    '/download/*',
    '/get-btalk',
    '/get-bmeet',
    '/invite/*',
    '/btalk',
    '/room/*'
  ]
};

export default serverModule.server;
