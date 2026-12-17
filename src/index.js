import { createApiServer } from './api/server.js';
import { AuthService } from './auth/auth-service.js';
import { openDatabase } from './db/database.js';
import { OpsStore } from './store/ops-store.js';

const port = Number(process.env.PORT ?? 3000);
const dbPath = process.env.PULSEGRID_DB ?? ':memory:';
const tokenSecret = process.env.PULSEGRID_SECRET ?? 'pulsegrid-dev-secret-key-change-me';

const db = openDatabase(dbPath);
const store = new OpsStore(db);
const authService = new AuthService({ store, tokenSecret });
const server = createApiServer({ store, authService });

server.listen(port, () => {
  console.log(`PulseGrid Ops listening on http://localhost:${port}`);
});
