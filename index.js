const { spawn, execSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ====================== COLORS ======================
const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
};

function log(msg, color = 'reset') {
  console.log(`${c[color] || ''}${msg}${c.reset}`);
}

function step(msg) {
  console.log(`${c.cyan}→${c.reset} ${msg}`);
}

function success(msg) {
  console.log(`${c.green}✓${c.reset} ${msg}`);
}

function warn(msg) {
  console.log(`${c.yellow}!${c.reset} ${msg}`);
}

function error(msg) {
  console.log(`${c.red}✗${c.reset} ${msg}`);
}

// ====================== LOAD / CREATE .env ======================
function loadEnv() {
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return {};

  const env = {};
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

function ensureEnvFile() {
  const envPath = path.join(process.cwd(), '.env');
  const existing = loadEnv();

  const hasUsername = existing.OPENCODE_SERVER_USERNAME && existing.OPENCODE_SERVER_USERNAME.trim() !== '';
  const hasPassword = existing.OPENCODE_SERVER_PASSWORD && existing.OPENCODE_SERVER_PASSWORD.trim() !== '';

  if (hasUsername && hasPassword) {
    return {
      username: existing.OPENCODE_SERVER_USERNAME,
      password: existing.OPENCODE_SERVER_PASSWORD,
      isDefault: false,
    };
  }

  const username = hasUsername ? existing.OPENCODE_SERVER_USERNAME : 'opencode';
  const password = hasPassword ? existing.OPENCODE_SERVER_PASSWORD : crypto.randomBytes(24).toString('hex');

  const content = `# OpenCode credentials
# Change these values and restart the server
OPENCODE_SERVER_USERNAME=${username}
OPENCODE_SERVER_PASSWORD=${password}
`;

  fs.writeFileSync(envPath, content, { mode: 0o600 });
  return { username, password, isDefault: true };
}

// ====================== MAIN ======================
async function main() {
  const CONTAINER_DIR = process.cwd();

  console.log('');
  log('  OpenCode on Pterodactyl', 'bold');
  log('  ────────────────────────', 'dim');
  console.log('');

  const creds = ensureEnvFile();
  process.env.OPENCODE_SERVER_USERNAME = creds.username;
  process.env.OPENCODE_SERVER_PASSWORD = creds.password;

  const PORT = process.env.SERVER_PORT || process.env.PORT || 3000;
  const HOST = '0.0.0.0';
  const PUBLIC_IP = process.env.SERVER_IP || process.env.SERVER_ALLOCATION || null;

  const devDir = path.join(CONTAINER_DIR, 'dev');
  if (!fs.existsSync(devDir)) {
    fs.mkdirSync(devDir, { recursive: true });
  }

  step('Preparing directories...');
  const dirs = [
    path.join(CONTAINER_DIR, 'bin'),
    path.join(CONTAINER_DIR, 'node_modules'),
    path.join(CONTAINER_DIR, '.config', 'opencode'),
    path.join(CONTAINER_DIR, '.local', 'share', 'opencode'),
  ];
  dirs.forEach((d) => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });
  success('Directories ready');

  step('Fixing permissions...');
  try {
    const uid = process.getuid ? process.getuid() : 1000;
    const gid = process.getgid ? process.getgid() : 1000;
    execSync(`chown -R ${uid}:${gid} "${CONTAINER_DIR}" 2>/dev/null || true`, { stdio: 'ignore' });
    execSync(`chmod -R u+rwX "${CONTAINER_DIR}" 2>/dev/null || true`, { stdio: 'ignore' });
    success('Permissions fixed');
  } catch {
    warn('Permission fix skipped');
  }

  step('Installing / updating OpenCode...');
  log('  This may take 30-90 seconds on first run. Please wait...', 'dim');

  try {
    await new Promise((resolve, reject) => {
      const npm = spawn(
        'npm',
        [
          'install',
          '@opencode/cli@latest',
          '--prefix', CONTAINER_DIR,
          '--no-fund',
          '--no-audit',
          '--ignore-scripts=false',
        ],
        {
          cwd: CONTAINER_DIR,
          env: process.env,
          stdio: 'ignore',
        }
      );

      npm.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error('npm install failed with code ' + code));
      });
      npm.on('error', reject);
    });

    const postinstallCandidates = [
      path.join(CONTAINER_DIR, 'node_modules', '@opencode', 'cli', 'postinstall.mjs'),
      path.join(CONTAINER_DIR, 'node_modules', '@opencode', 'cli', 'postinstall.js'),
    ];
    for (const p of postinstallCandidates) {
      if (fs.existsSync(p)) {
        execSync(`node "${p}"`, { stdio: 'ignore', cwd: CONTAINER_DIR });
        break;
      }
    }

    success('OpenCode ready');
  } catch (e) {
    error('Failed to install OpenCode');
    console.error(e.message);
    process.exit(1);
  }

  const configPath = path.join(CONTAINER_DIR, '.config', 'opencode', 'opencode.json');
  fs.writeFileSync(
    configPath,
    JSON.stringify(
      {
        $schema: 'https://opencode.ai/config.json',
        permission: 'allow',
      },
      null,
      2
    )
  );

  process.env.PATH = [
    path.join(CONTAINER_DIR, 'bin'),
    path.join(CONTAINER_DIR, 'node_modules', '.bin'),
    path.join(CONTAINER_DIR, '.opencode', 'bin'),
    process.env.PATH,
  ].join(':');

  let bin = null;
  const possible = [
    path.join(CONTAINER_DIR, 'node_modules', '.bin', 'opencode'),
    path.join(CONTAINER_DIR, 'node_modules', '@opencode', 'cli', 'bin', 'opencode'),
    path.join(CONTAINER_DIR, 'bin', 'opencode'),
  ];
  for (const p of possible) {
    if (fs.existsSync(p)) {
      bin = p;
      try {
        fs.chmodSync(p, 0o755);
      } catch {}
      break;
    }
  }
  if (!bin) bin = 'npx';

  let publicUrl = `http://YOUR_SERVER_IP:${PORT}`;
  if (PUBLIC_IP) {
    publicUrl = `http://${PUBLIC_IP}:${PORT}`;
  }

  console.log('');
  log('  ────────────────────────', 'dim');
  log(`  ${c.green}OpenCode is starting${c.reset}`, 'bold');
  console.log('');
  log(`  Public URL  ${c.cyan}${publicUrl}${c.reset}`);
  console.log('');

  if (creds.isDefault) {
    warn('A secure password was generated and saved in .env.');
    warn('The default username is still in use; edit .env to change it.');
    console.log('');
  } else {
    log(`  ${c.dim}Want to change username / password?${c.reset}`);
    log(`  ${c.dim}→ Edit the .env file and restart the server${c.reset}`);
    console.log('');
  }

  log('  ────────────────────────', 'dim');
  console.log('');

  const args =
    bin === 'npx'
      ? ['@opencode/cli', 'serve', '--hostname', HOST, '--port', String(PORT)]
      : ['serve', '--hostname', HOST, '--port', String(PORT)];

  const child = spawn(bin, args, {
    cwd: CONTAINER_DIR,
    env: process.env,
    shell: false,
    stdio: ['inherit', 'pipe', 'pipe'],
  });

  const filterOutput = (data) => {
    const text = data.toString();
    if (/listening on|0\.0\.0\.0/i.test(text)) return;
    process.stdout.write(text);
  };

  child.stdout.on('data', filterOutput);
  child.stderr.on('data', filterOutput);

  child.on('error', (err) => {
    error('Failed to start OpenCode: ' + err.message);
    process.exit(1);
  });

  child.on('exit', (code) => {
    process.exit(code || 0);
  });

  process.on('SIGINT', () => child.kill('SIGINT'));
  process.on('SIGTERM', () => child.kill('SIGTERM'));
}

main().catch((err) => {
  error('Fatal error: ' + err.message);
  process.exit(1);
});
