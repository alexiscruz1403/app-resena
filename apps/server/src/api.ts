import { buildApp } from './app.js';
import { loadEnv } from './env.js';
import { onShutdown } from './shutdown.js';

const env = loadEnv();
const app = await buildApp(env);
onShutdown(app.log, () => app.close());
await app.listen({ host: '0.0.0.0', port: env.PORT });
