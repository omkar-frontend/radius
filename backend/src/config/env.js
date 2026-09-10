const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY'];

const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`\n  Missing env vars: ${missing.join(', ')}\n  Add them to backend/.env\n`);
  process.exit(1);
}

export const env = {
  port: Number(process.env.PORT ?? 5001),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  // Comma-separated so prod and localhost can both be allowed.
  frontendUrls: (process.env.FRONTEND_URL ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
  dbSchema: process.env.SUPABASE_DB_SCHEMA ?? 'gym',
  // Optional: without it /api/push/key answers 501 and reminders stay off.
  // The private half belongs to the sender job, never to this process.
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? null,
};

export const isProd = env.nodeEnv === 'production';
