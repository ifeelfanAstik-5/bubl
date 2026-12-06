import 'dotenv/config';
import { serve } from '@hono/node-server';
import app from './app';

const PORT = Number(process.env.PORT) || 3001;

// Server boot: If running inside Bun, export default fetch handler
if (typeof (globalThis as any).Bun !== 'undefined') {
  console.log(`🫧 Bubl server running natively on Bun at http://localhost:${PORT}`);
  (globalThis as any).Bun.serve({
    fetch: app.fetch,
    port: PORT
  });
} else {
  // Running on Node.js / tsx
  serve(
    {
      fetch: app.fetch,
      port: PORT,
      hostname: '0.0.0.0'
    },
    (info) => {
      console.log(`🫧 Bubl server running via @hono/node-server at http://${info.address}:${info.port}`);
    }
  );
}
