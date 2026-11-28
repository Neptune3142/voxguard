import { config } from './config.js';
import { createContext } from './bootstrap.js';
import { createApp } from './app.js';
import { bootstrapAdmin } from './lib/users.js';
import { logger } from './lib/logger.js';

const ctx = createContext(config);
const admin = bootstrapAdmin(ctx.db, config.BOOTSTRAP_ADMIN_EMAIL, config.BOOTSTRAP_ADMIN_PASSWORD);
if (!config.AUTH_REQUIRED) logger.info('Local mode: no sign-in required (API bound to 127.0.0.1). Set AUTH_REQUIRED=true for multi-user use.');
if (admin.created && config.AUTH_REQUIRED) {
  console.log('\n┌─ ION first run ─────────────────────────────────────');
  console.log(`│ Admin created: ${config.BOOTSTRAP_ADMIN_EMAIL}`);
  console.log(`│ Password: ${admin.password}${admin.generated ? '   (generated — shown once)' : ''}`);
  console.log('└─────────────────────────────────────────────────────\n');
}
createApp(ctx).listen(config.PORT, '127.0.0.1', () => logger.info(`ION API listening on http://127.0.0.1:${config.PORT}`));
