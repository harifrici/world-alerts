import { openDb, runMigrations } from './client.js';

const db = openDb();
runMigrations(db);
db.$client.close();
console.log('migrations applied');
