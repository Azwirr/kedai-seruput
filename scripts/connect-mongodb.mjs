// Sets up the MongoDB connection for this computer: asks for the database user and password
// (the password is not shown while typing), builds the connection string, checks it can reach the
// cluster, and writes MONGODB_URI and MONGODB_DB into .env. The password is never printed.
//
//   npm run db:connect
//   npm run db:connect -- --host yourcluster.abcde.mongodb.net
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';

const ENV_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
const DEFAULT_HOST = 'kedaiseruput.fjlx3qh.mongodb.net';
const LOCAL_DB = 'kedai_seruput_dev'; // this computer uses its own database, never the live site's

// One reader for all questions. While a hidden answer is typed, nothing but the final line break is shown.
// Typed in a terminal: readline shows each question and keeps it on screen while you type. For the
// password it redraws only the question, never the typed characters. Piped in (tests): answers are
// read in order.
const typing = Boolean(process.stdin.isTTY);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: typing });
let mask = null; // the question whose answer is hidden right now
const show = rl._writeToOutput.bind(rl);
rl._writeToOutput = (text) => {
  if (mask === null) show(text);
  else if (text.startsWith(mask)) show(mask);
  else if (/[\r\n]/.test(text)) show('\n');
};
const piped = typing ? null : rl[Symbol.asyncIterator]();

async function ask(question, { hidden = false, fallback = '' } = {}) {
  let answer;
  if (typing) {
    answer = await new Promise((resolve) => {
      mask = hidden ? question : null;
      rl.question(question, resolve);
    });
    mask = null;
  } else {
    process.stdout.write(question);
    const { value, done } = await piped.next();
    process.stdout.write('\n');
    answer = done ? '' : value;
  }
  return answer.trim() || fallback;
}

/** Sets KEY=value in .env, replacing an existing line or adding one. Other lines are kept as they are. */
function setEnv(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(text)) return text.replace(re, () => line);
  return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`;
}

const hostArg = process.argv.indexOf('--host');
const host = hostArg > 0 ? process.argv[hostArg + 1] : await ask(`Cluster address [${DEFAULT_HOST}]: `, { fallback: DEFAULT_HOST });
if (!/^[a-z0-9.-]+\.mongodb\.net$/i.test(host)) {
  console.error('That does not look like an Atlas cluster address (it ends in .mongodb.net).');
  process.exit(1);
}
const user = await ask('Database user: ');
const password = await ask('Database password (hidden): ', { hidden: true });
rl.close();
if (!user || !password) {
  console.error('Both the database user and the password are needed.');
  process.exit(1);
}

// Symbols in the user or password are encoded, so any password works.
const uri = `mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}/?retryWrites=true&w=majority&appName=kedaiseruput`;

console.log('Checking the connection...');
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
try {
  await client.connect();
  await client.db('admin').command({ ping: 1 });
  console.log('Connected to MongoDB.');
} catch (err) {
  const msg = String(err?.message || err);
  if (/auth/i.test(msg)) {
    console.error('The user or password was not accepted. Check them in Atlas, Database Access.');
  } else if (/whitelist|not authorized|ENOTFOUND|querySrv|timed out|Server selection/i.test(msg)) {
    console.error('Could not reach the cluster. In Atlas, Network Access, allow your address (or 0.0.0.0/0), and check the cluster address.');
  } else {
    console.error(`Could not connect: ${err?.name || 'error'}.`);
  }
  console.error('.env was not changed.');
  process.exit(1);
} finally {
  await client.close().catch(() => {});
}

let env = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
env = setEnv(env, 'MONGODB_URI', uri);
env = setEnv(env, 'MONGODB_DB', LOCAL_DB);
fs.writeFileSync(ENV_FILE, env);

console.log(`Saved MONGODB_URI and MONGODB_DB=${LOCAL_DB} in .env.`);
console.log('For Vercel: copy the MONGODB_URI line from .env into Project, Settings, Environment Variables');
console.log('(do not add MONGODB_DB there, so the live site uses its own database), then redeploy.');
