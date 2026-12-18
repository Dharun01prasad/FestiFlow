import { startServer } from './server.ts';

startServer().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
