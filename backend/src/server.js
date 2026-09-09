import { createApp } from './app.js';
import { env } from './config/env.js';

createApp().listen(env.port, () => {
  console.log(`\n  🌿 GymTrack API listening on http://localhost:${env.port}`);
  console.log(`     db schema: ${env.dbSchema}`);
  console.log(`     origins:   ${env.frontendUrls.join(', ')}\n`);
});
