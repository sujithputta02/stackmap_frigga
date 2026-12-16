import { createApp } from './app.js';
import { connectDB } from './config/db.js';
import { env } from './config/env.js';

async function start() {
  try {
    await connectDB();
    const app = createApp();
    app.listen(env.port, () => {
      console.log(`StackMap API listening on http://localhost:${env.port}`);
    });
  } catch (err) {
    console.error('Failed to start StackMap server:', err.message);
    process.exit(1);
  }
}

start();
