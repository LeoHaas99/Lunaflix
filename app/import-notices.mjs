import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// Optional local handoff to a download manager. No titles, paths, login
// details or executable commands are written to the queue.
export function importNotifier(directory, waitMs = 1500) {
  return async (source, snapshot) => {
    if (!directory) return;
    const folder = await fs.lstat(directory).catch(() => null);
    if (!folder?.isDirectory() || folder.isSymbolicLink()) return;
    const enabled = await fs.lstat(path.join(directory, 'enabled')).catch(() => null);
    if (!enabled?.isFile()) return;
    const key = createHash('sha256')
      .update(path.resolve(source).toLowerCase() + '\n' + snapshot.size)
      .digest('hex');
    const name = key + '.' + Math.floor(snapshot.ctimeMs) + '.' + Date.now() + '.ready';
    const notice = path.join(directory, name);
    await fs.writeFile(notice, '', {flag: 'wx'});
    // Give a running client a moment to release the original before unlink.
    // A closed client can still consume the notice after it starts again.
    const until = performance.now() + waitMs;
    while (performance.now() < until && await fs.lstat(notice).catch(() => null)) await delay(40);
  };
}

export const notifyVerifiedImport = importNotifier(
  process.platform === 'win32' && process.env.LOCALAPPDATA && !process.env.REELROOM_DATA
    ? path.join(process.env.LOCALAPPDATA, 'Lunaflix', 'Verified Imports') : null
);
