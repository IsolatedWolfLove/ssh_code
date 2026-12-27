import { createHash, randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import type { SFTPWrapper, Stats } from 'ssh2';

import type { RemoteFilePayload, SaveRemoteFileInput, SaveRemoteFileResult } from '../shared/contracts';
import { quoteForShell } from './shell';

const maxTextBytes = 8 << 20;
const unsupported = 'Cannot edit a binary file or files larger than 8 MiB';
const revision = (text: string) => createHash('sha256').update(text).digest('hex');
const temporary = (path: string) => posix.join(posix.dirname(path), `.sshstudio-${randomUUID()}.tmp`);

type Exec = (command: string) => Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
type Shell = { run: Exec; read: (path: string) => Readable; create: (path: string, content: string) => Promise<void> };

export function childPath(parent: string, name: string) {
  if (!name || name === '.' || name === '..' || /[\\/\0]/.test(name)) throw new Error('Invalid entry name');
  return posix.join(parent, name);
}

function sftpCall(action: (callback: (error?: Error | null) => void) => void) {
  return new Promise<void>((resolve, reject) => action(error => error ? reject(error) : resolve()));
}

// Use the connection captured at the beginning of an editor operation for
// every step, including rollback on servers without the OpenSSH extension.
export class RemoteFiles {
  constructor(private readonly sftp: SFTPWrapper | null, private readonly shell: Shell) {}

  private async run(command: string) {
    const result = await this.shell.run(command);
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'Remote file operation failed');
    return result.stdout;
  }

  private async stat(path: string): Promise<Stats | undefined> {
    const sftp = this.sftp;
    if (!sftp) return undefined;
    return await new Promise((resolve, reject) => sftp.lstat(path, (error, stats) => {
      if (!error) resolve(stats);
      else if (Number((error as NodeJS.ErrnoException).code) === 2) resolve(undefined);
      else reject(error);
    }));
  }

  private async fileMode(path: string) {
    if (this.sftp) {
      const info = await this.stat(path);
      if (info && !info.isFile()) throw new Error('Open the target of a symbolic link directly');
      return info ? info.mode & 0o777 : undefined;
    }
    const output = await this.run(`p=${quoteForShell(path)}; [ ! -L "$p" ] || exit 1; [ -e "$p" ] || exit 0; [ -f "$p" ] || exit 1; stat -c %a -- "$p" 2>/dev/null || stat -f %Lp "$p"`);
    return output.trim() ? parseInt(output.trim(), 8) & 0o777 : undefined;
  }

  async read(path: string): Promise<RemoteFilePayload> {
    const source = this.sftp ? this.sftp.createReadStream(path) : this.shell.read(path);
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of source) {
      const bytes = Buffer.from(chunk);
      total += bytes.length;
      if (total > maxTextBytes || bytes.includes(0)) throw new Error(unsupported);
      chunks.push(bytes);
    }
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
    return { path, content, revision: revision(content) };
  }

  async create(path: string, content = '') {
    const sftp = this.sftp;
    if (!sftp) return this.shell.create(path, content);
    await sftpCall(done => sftp.writeFile(path, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' }, done));
  }

  async rename(from: string, to: string) {
    const sftp = this.sftp;
    if (sftp) {
      if (await this.stat(to)) throw new Error(`${to} already exists`);
      return sftpCall(done => sftp.rename(from, to, done));
    }
    await this.run(`f=${quoteForShell(from)}; t=${quoteForShell(to)}; [ ! -e "$t" ] && [ ! -L "$t" ] && mv -n -- "$f" "$t" && [ ! -e "$f" ] && [ ! -L "$f" ]`);
  }

  async publish(from: string, to: string) {
    const sftp = this.sftp;
    const mode = await this.fileMode(to);
    if (mode === undefined) return this.rename(from, to);
    if (!sftp) {
      await this.run(`mv -f -- ${quoteForShell(from)} ${quoteForShell(to)}`);
      return;
    }
    try {
      await sftpCall(done => sftp.ext_openssh_rename(from, to, done));
    } catch {
      const backup = temporary(to);
      await this.rename(to, backup);
      try {
        await this.rename(from, to);
      } catch (error) {
        await this.rename(backup, to).catch(() => { throw new Error(`Original retained at ${backup}`); });
        throw error;
      }
      await sftpCall(done => sftp.unlink(backup, done));
    }
  }

  async save({ path, content, expectedRevision }: SaveRemoteFileInput): Promise<SaveRemoteFileResult> {
    if (Buffer.byteLength(content) > maxTextBytes || content.includes('\0')) throw new Error(unsupported);
    const mode = await this.fileMode(path);
    const tmp = temporary(path);
    await this.create(tmp, content);
    try {
      if (expectedRevision) {
        const current = await this.read(path);
        if (current.revision !== expectedRevision) return { path, savedAt: '', conflict: current };
      }
      const sftp = this.sftp;
      if (mode !== undefined) {
        if (sftp) await sftpCall(done => sftp.chmod(tmp, mode, done));
        else await this.run(`chmod ${mode.toString(8)} ${quoteForShell(tmp)}`);
      }
      await this.publish(tmp, path);
      return { path, savedAt: new Date().toISOString(), revision: revision(content) };
    } finally {
      const sftp = this.sftp;
      if (sftp) await sftpCall(done => sftp.unlink(tmp, done)).catch(() => undefined);
      else await this.run(`rm -f -- ${quoteForShell(tmp)}`).catch(() => undefined);
    }
  }
}
