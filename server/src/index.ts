import { buildApp } from './app.js';
import { openDb, runMigrations } from './db/client.js';

// API_PORT (not PORT): dev tooling often sets PORT for the web server, which would make both bind the same port.
const port = Number(process.env.API_PORT ?? 3000);

const db = openDb();
runMigrations(db);

const app = buildApp({ serveWeb: process.env.NODE_ENV === 'production' });

app.listen({ port, host: '127.0.0.1' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
