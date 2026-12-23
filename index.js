const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const CONTAINER_DIR = process.cwd();
dotenv.config({ path: path.join(CONTAINER_DIR, '.env') });

const PORT = Number(process.env.SERVER_PORT);
const USERNAME = process.env.OPENCODE_SERVER_USERNAME;
const PASSWORD = process.env.OPENCODE_SERVER_PASSWORD;
const HOST = '0.0.0.0';
const LOCAL_BIN = path.join(CONTAINER_DIR, 'bin');
const NODE_MODULES = path.join(CONTAINER_DIR, 'node_modules');
const OPENCODE_PKG = '@opencode/cli';

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('[OpenCode-Starter] Set SERVER_PORT in .env to a port from 1 to 65535.');
  process.exit(1);
}

if (!PASSWORD) {
  console.error('[OpenCode-Starter] Set OPENCODE_SERVER_PASSWORD in .env.');
  process.exit(1);
}

if (!USERNAME) {
  console.error('[OpenCode-Starter] Set OPENCODE_SERVER_USERNAME in .env.');
  process.exit(1);
}

function log(msg) {
  console.log('[OpenCode-Starter] ' + msg);
}

function run(cmd, options = {}) {
  try {
    execSync(cmd, {
      stdio: 'inherit',
      cwd: CONTAINER_DIR,
      env: process.env,
      shell: true,
      ...options
    });
  } catch (err) {
    log('Command failed: ' + cmd);
  }
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    log('Created: ' + dir);
  }
}

function main() {
  log('========================================');
  log('Starting OpenCode v2 (serve mode)...');
  log('Working directory : ' + CONTAINER_DIR);
  log('Port              : ' + PORT);
  log('Server IP         : ' + (process.env.SERVER_IP || 'N/A'));
  log('========================================');

  process.env.OPENCODE_SERVER_USERNAME = USERNAME;
  process.env.OPENCODE_SERVER_PASSWORD = PASSWORD;

  ensureDir(LOCAL_BIN);
  ensureDir(NODE_MODULES);
  ensureDir(path.join(CONTAINER_DIR, '.config', 'opencode'));
  ensureDir(path.join(CONTAINER_DIR, '.local', 'share', 'opencode'));

  log('Fixing file permissions...');
  try {
    const uid = process.getuid ? process.getuid() : 1000;
    const gid = process.getgid ? process.getgid() : 1000;
    run('chown -R ' + uid + ':' + gid + ' "' + CONTAINER_DIR + '"');
    run('chmod -R u+rwX "' + CONTAINER_DIR + '"');
    log('Permissions fixed');
  } catch (e) {
    log('Permission fix warning');
  }

  log('Installing / Updating OpenCode v2...');
  run('npm install ' + OPENCODE_PKG + '@latest --prefix "' + CONTAINER_DIR + '" --no-fund --no-audit --ignore-scripts=false');

  const postinstallCandidates = [
    path.join(NODE_MODULES, '@opencode', 'cli', 'postinstall.mjs'),
    path.join(NODE_MODULES, '@opencode', 'cli', 'postinstall.js')
  ];
  for (const candidate of postinstallCandidates) {
    if (fs.existsSync(candidate)) {
      log('Running postinstall...');
      run('node "' + candidate + '"');
      break;
    }
  }

  const configPath = path.join(CONTAINER_DIR, '.config', 'opencode', 'opencode.json');
  const configContent = JSON.stringify({
    "$schema": "https://opencode.ai/config.json",
    "permission": "allow"
  }, null, 2);
  fs.writeFileSync(configPath, configContent);
  log('Config written');

  process.env.PATH = [
    LOCAL_BIN,
    path.join(NODE_MODULES, '.bin'),
    path.join(CONTAINER_DIR, '.opencode', 'bin'),
    process.env.PATH
  ].join(':');

  let opencodeBin = null;
  const possibleBins = [
    path.join(NODE_MODULES, '.bin', 'opencode'),
    path.join(NODE_MODULES, '@opencode', 'cli', 'bin', 'opencode'),
    path.join(CONTAINER_DIR, 'bin', 'opencode'),
    path.join(CONTAINER_DIR, '.opencode', 'bin', 'opencode')
  ];

  for (const possibleBin of possibleBins) {
    if (fs.existsSync(possibleBin)) {
      opencodeBin = possibleBin;
      try { fs.chmodSync(opencodeBin, '755'); } catch (e) {}
      break;
    }
  }

  if (!opencodeBin) {
    log('Using npx fallback');
    opencodeBin = 'npx';
  } else {
    log('Using binary: ' + opencodeBin);
  }

  try {
    if (opencodeBin !== 'npx') {
      const version = execSync('"' + opencodeBin + '" --version', { encoding: 'utf8' }).trim();
      log('OpenCode version: ' + version);
    }
  } catch (e) {}

  log('========================================');
  log('Launching: opencode serve');
  log('URL: http://' + (process.env.SERVER_IP || 'YOUR_IP') + ':' + PORT);
  log('Username: ' + USERNAME);
  log('========================================');

  const args = opencodeBin === 'npx'
    ? [OPENCODE_PKG, 'serve', '--hostname', HOST, '--port', String(PORT)]
    : ['serve', '--hostname', HOST, '--port', String(PORT)];

  const child = spawn(opencodeBin, args, {
    stdio: 'inherit',
    cwd: CONTAINER_DIR,
    env: process.env,
    shell: false
  });

  child.on('error', function (err) {
    log('Failed to start: ' + err.message);
    process.exit(1);
  });

  child.on('exit', function (code) {
    log('Exited with code ' + code);
    process.exit(code || 0);
  });

  process.on('SIGINT', function () { child.kill('SIGINT'); });
  process.on('SIGTERM', function () { child.kill('SIGTERM'); });
}

main();
