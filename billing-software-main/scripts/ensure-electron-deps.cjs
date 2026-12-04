const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function findPrebuildInstallBin() {
  const pnpmDir = path.join(__dirname, '..', 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    const entries = fs.readdirSync(pnpmDir);
    const prebuildPkg = entries.find(e => e.startsWith('prebuild-install@'));
    if (prebuildPkg) {
      const candidate = path.join(pnpmDir, prebuildPkg, 'node_modules', 'prebuild-install', 'bin.js');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const direct = path.join(__dirname, '..', 'node_modules', 'prebuild-install', 'bin.js');
  if (fs.existsSync(direct)) return direct;
  return null;
}

const bin = findPrebuildInstallBin();
if (!bin) {
  console.warn('[Deps] Could not locate prebuild-install bin.js');
  process.exit(0);
}

const betterSqliteDir = path.join(__dirname, '..', 'node_modules', 'better-sqlite3');
console.log('[Deps] Downloading/verifying better-sqlite3 prebuild for Electron 42.11.15...');
const res = spawnSync(process.execPath, [bin, '--runtime=electron', '--target=42.11.15'], {
  cwd: betterSqliteDir,
  stdio: 'inherit'
});

if (res.status !== 0) {
  console.warn('[Deps] Prebuild installation had non-zero exit code:', res.status);
} else {
  console.log('[Deps] ✅ better-sqlite3 prebuild for Electron is ready.');
}
