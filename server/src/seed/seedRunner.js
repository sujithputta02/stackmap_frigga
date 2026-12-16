import { connectDB, disconnectDB } from '../config/db.js';
import { loadDemoProject } from './demoSeeder.js';

async function run() {
  try {
    await connectDB();
    const project = await loadDemoProject({ reset: true });
    console.log(`Seeded demo project: ${project.name} (${project._id})`);
  } finally {
    await disconnectDB();
  }
}

run().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
