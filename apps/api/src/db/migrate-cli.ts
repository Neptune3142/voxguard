import { config } from '../config.js';
import { openDb } from './index.js';
const db = openDb(config.dbFile);
console.log('Database ready at', config.dbFile, '- migrations up to date');
db.close();
