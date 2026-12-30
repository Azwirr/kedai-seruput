import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { createSimulatedProvider } from './src/payment.js';
import { createMidtransProvider } from './src/midtrans.js';
import { createFileStore } from './src/store.js';
import { createMongoStore } from './src/mongo-store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
const providerName = process.env.PAYMENT_PROVIDER || 'simulated';

// Separate PINs: cashier handles payments/counter orders, kitchen handles paid orders, owner monitors the store.
const pins = {
  cashier: (process.env.CASHIER_PIN || process.env.STAFF_PIN || '123456').trim(),
  kitchen: (process.env.KITCHEN_PIN || '654321').trim(),
  owner: (process.env.OWNER_PIN || '9999').trim(),
};
const MIN_PIN_LENGTH = 6;
const livePayments = providerName === 'midtrans' && process.env.MIDTRANS_ENV === 'production';
if (new Set(Object.values(pins)).size !== Object.values(pins).length) {
  console.error('Cannot start: CASHIER_PIN, KITCHEN_PIN and OWNER_PIN must all be different.');
  process.exit(1);
}
for (const [name, role] of [['CASHIER_PIN', 'cashier'], ['KITCHEN_PIN', 'kitchen'], ['OWNER_PIN', 'owner']]) {
  const configuredInEnv = name === 'CASHIER_PIN' ? process.env.CASHIER_PIN || process.env.STAFF_PIN : process.env[name];
  const problem = !configuredInEnv ? 'is not set (a demo PIN is used)' : pins[role].length < MIN_PIN_LENGTH ? `is shorter than ${MIN_PIN_LENGTH} digits` : null;
  if (!problem) continue;
  if (livePayments) {
    console.error(`Cannot start with real payments: ${name} ${problem}. Use ${MIN_PIN_LENGTH} or more digits in .env.`);
    process.exit(1);
  }
  console.warn(`Warning: ${name} ${problem}. Use ${MIN_PIN_LENGTH} or more digits before real use; short PINs are easier to guess.`);
}

// SESSION_SECRET signs the login cookie. A short one could be guessed by someone holding a staff cookie,
// who could then make an owner cookie, so it is not used at all.
let sessionSecret = process.env.SESSION_SECRET?.trim() || undefined;
if (sessionSecret && sessionSecret.length < 32) {
  console.warn('Warning: SESSION_SECRET is shorter than 32 characters, so it is ignored. Staff will sign in again after each restart.');
  console.warn('  Make one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  sessionSecret = undefined;
}
if (process.env.VERCEL && !sessionSecret) {
  console.error('Cannot start: Vercel requires a stable SESSION_SECRET with at least 32 characters.');
  console.error('Set it in Project Settings > Environment Variables, then redeploy.');
  process.exit(1);
}

// Stops with a plain message when the Midtrans key is missing, and warns when it looks like the wrong kind.
function midtransKey(env) {
  const key = (process.env.MIDTRANS_SERVER_KEY || '').trim();
  if (!key || key.includes('your-sandbox-key')) {
    console.error('Cannot start: MIDTRANS_SERVER_KEY is empty.');
    console.error('Open .env and paste your Midtrans Server Key after MIDTRANS_SERVER_KEY= (or set PAYMENT_PROVIDER=simulated for the demo).');
    process.exit(1);
  }
  if (env === 'sandbox' && !key.startsWith('SB-')) {
    console.warn('Warning: MIDTRANS_ENV is sandbox, but sandbox keys usually start with "SB-Mid-server-". Check that Sandbox was selected in the Midtrans dashboard when you copied the key.');
  }
  if (env === 'production' && key.startsWith('SB-')) {
    console.warn('Warning: MIDTRANS_ENV is production, but this looks like a sandbox key (SB-...). Midtrans will refuse it.');
  }
  return key;
}

let paymentProvider;
if (providerName === 'midtrans') {
  const env = process.env.MIDTRANS_ENV === 'production' ? 'production' : 'sandbox';
  paymentProvider = createMidtransProvider({ serverKey: midtransKey(env), env });
  console.log(`Payments: Midtrans (${env})`);
} else if (providerName === 'simulated') {
  paymentProvider = createSimulatedProvider();
  console.log('Payments: simulated demo (no money is charged)');
} else {
  throw new Error(`Unknown PAYMENT_PROVIDER "${providerName}". Use "midtrans" or "simulated".`);
}

// Where orders and the menu are kept: MongoDB when MONGODB_URI is set (needed on Vercel, where files do
// not last), otherwise a JSON file on this computer.
const mongoUri = (process.env.MONGODB_URI || '').trim();
if (!mongoUri && process.env.VERCEL) {
  console.error('WARNING: MONGODB_URI is not set. Vercel cannot save data/db.json between requests,');
  console.error('  so placing orders, paying and changing the menu will fail.');
  console.error('  Add MONGODB_URI in the Vercel project (Settings > Environment Variables), then redeploy.');
}
const dataFile = process.env.DATA_FILE || path.join(here, 'data', 'db.json');
const store = mongoUri
  ? createMongoStore({ uri: mongoUri, dbName: process.env.MONGODB_DB || 'kedai_seruput' })
  : createFileStore(dataFile);
console.log(mongoUri ? `Data: MongoDB, database ${process.env.MONGODB_DB || 'kedai_seruput'}` : `Data: file ${dataFile}`);

const app = createApp({
  store,
  pins,
  // Optional: keeps staff signed in across restarts. Without it, everyone signs in again after a restart.
  sessionSecret,
  paymentProvider,
  simulatedPayments: process.env.SIMULATED_PAYMENTS !== 'off',
  // Address printed in the table QR codes, e.g. https://kedai-seruput.example. Phones cannot reach localhost.
  publicUrl: process.env.PUBLIC_URL || null,
  // Set TRUST_PROXY=1 only when a reverse proxy or hosting platform sits in front of this server.
  trustProxy: process.env.TRUST_PROXY === '1',
});

app.listen(port, () => {
  console.log(`Kedai Seruput running at http://localhost:${port}`);
  console.log(`  Customers (table QR): http://localhost:${port}/?table=1`);
  console.log(`  Staff:  http://localhost:${port}/staff     Owner: http://localhost:${port}/owner`);
  console.log(`  Queue screen: http://localhost:${port}/queue`);
});
