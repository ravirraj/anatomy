import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdir,open,readFile,unlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EmbeddingBackend } from './provider.ts';
import { EmbeddingError } from './provider.ts';

type LockOwner = {
  version: 1;
  token: string;
  pid: number;
  platform: string;
  hostname: string;
  bootId: string | null;
  bootApproxMs: number;
  startedAt: string;
};

function readBootId(): string | null {
  try {
    const id = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    return id || null;
  } catch {
    return null;
  }
}

function currentLockOwner(): LockOwner {
  return {
    version: 1,
    token: randomUUID(),
    pid: process.pid,
    platform: process.platform,
    hostname: os.hostname(),
    bootId: readBootId(),
    bootApproxMs: Math.floor(Date.now() - os.uptime() * 1000),
    startedAt: new Date().toISOString(),
  };
}

function parseLockOwner(raw: string): LockOwner | null {
  try {
    const parsed = JSON.parse(raw) as Partial<LockOwner>;
    if (
      parsed?.version === 1 &&
      typeof parsed.token === 'string' && parsed.token.length > 0 &&
      Number.isInteger(parsed.pid) && (parsed.pid as number) > 0 &&
      typeof parsed.platform === 'string' &&
      typeof parsed.hostname === 'string' &&
      (parsed.bootId === null || typeof parsed.bootId === 'string') &&
      typeof parsed.bootApproxMs === 'number' && Number.isFinite(parsed.bootApproxMs) &&
      typeof parsed.startedAt === 'string'
    ) {
      return parsed as LockOwner;
    }
  } catch {
    // Non-JSON or legacy lockfiles are treated as unverifiable.
  }
  return null;
}

function isHostRestart(owner: LockOwner, current: LockOwner): boolean {
  if (owner.platform !== current.platform || owner.hostname !== current.hostname) return false;
  if (owner.bootId && current.bootId) return owner.bootId !== current.bootId;
  return Math.abs(owner.bootApproxMs - current.bootApproxMs) > 10_000;
}

function isPidDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return code === 'ESRCH';
  }
}

function isConfirmedDeadOwner(owner: LockOwner, current: LockOwner): boolean {
  // Never probe PIDs across OS/container namespaces and never steal solely by age.
  if (owner.platform !== current.platform || owner.hostname !== current.hostname) return false;
  if (isHostRestart(owner, current)) return true;
  return isPidDead(owner.pid);
}

async function readLockOwnerWithSettle(lockPath: string): Promise<{ raw: string; owner: LockOwner | null }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const raw = await readFile(lockPath, 'utf8').catch(() => '');
    if (raw.trim().length > 0) return { raw, owner: parseLockOwner(raw) };
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const raw = await readFile(lockPath, 'utf8').catch(() => '');
  return { raw, owner: parseLockOwner(raw) };
}

function recoveryDetail(lockPath: string, owner: LockOwner | null): string {
  if (!owner) {
    return `lock ${lockPath} is held by an unrecognized owner; confirm no embedding worker or container is active before removing it`;
  }
  return `lock ${lockPath} is held by pid ${owner.pid} on ${owner.platform}/${owner.hostname} since ${owner.startedAt}; confirm that process/container has exited before removing it`;
}

async function tryRemoveConfirmedStaleLock(lockPath: string, expectedToken: string, current: LockOwner): Promise<boolean> {
  const recoverPath = `${lockPath}.recover`;
  let recoverHandle;
  try {
    recoverHandle = await open(recoverPath, 'wx', 0o600);
    await recoverHandle.writeFile(JSON.stringify(current), 'utf8');
  } catch (error) {
    await recoverHandle?.close().catch(() => {});
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== 'EEXIST') return false;
    const { owner: recOwner } = await readLockOwnerWithSettle(recoverPath);
    if (!recOwner || !isConfirmedDeadOwner(recOwner, current)) return false;
    await unlink(recoverPath).catch(() => {});
    try {
      recoverHandle = await open(recoverPath, 'wx', 0o600);
      await recoverHandle.writeFile(JSON.stringify(current), 'utf8');
    } catch {
      await recoverHandle?.close().catch(() => {});
      return false;
    }
  }
  try {
    const latest = await readFile(lockPath, 'utf8').catch(() => '');
    if (parseLockOwner(latest)?.token !== expectedToken) return false;
    await unlink(lockPath).catch(() => {});
    return true;
  } finally {
    await recoverHandle?.close().catch(() => {});
    await unlink(recoverPath).catch(() => {});
  }
}

/** Exclusive filesystem ownership spans the complete native session lifetime.
 * All application and worker processes on an accepted single host use the same
 * absolute lock path. Stale locks are only recovered when owner death is
 * positively established in the same OS/host namespace; cross-namespace or
 * ambiguous locks fail closed with actionable recovery instructions. */
export function exclusivelyOwnedBackend(backend:EmbeddingBackend,lockPath:string):EmbeddingBackend {
  let release:(()=>Promise<void>)|undefined;
  let acquiring:Promise<void>|undefined;
  let closed=false;
  const acquire=()=>acquiring??=(async()=>{
    await mkdir(path.dirname(lockPath),{recursive:true});
    const current = currentLockOwner();
    let handle;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        handle = await open(lockPath, 'wx', 0o600);
        await handle.writeFile(JSON.stringify(current), 'utf8');
        await handle.sync().catch(() => {});
        break;
      } catch (error) {
        await handle?.close().catch(() => {});
        handle = undefined;
        const code = (error as NodeJS.ErrnoException)?.code;
        if (code !== 'EEXIST') throw new EmbeddingError('queue-full', `cannot acquire lock ${lockPath}`);
        const { owner } = await readLockOwnerWithSettle(lockPath);
        if (attempt === 0 && owner && isConfirmedDeadOwner(owner, current)) {
          if (await tryRemoveConfirmedStaleLock(lockPath, owner.token, current)) {
            continue;
          }
        }
        throw new EmbeddingError('queue-full', recoveryDetail(lockPath, owner));
      }
    }
    if (!handle) throw new EmbeddingError('queue-full', `cannot acquire lock ${lockPath}`);
    release = async () => {
      await handle.close().catch(() => {});
      const latest = await readFile(lockPath, 'utf8').catch(() => '');
      if (parseLockOwner(latest)?.token === current.token) {
        await unlink(lockPath).catch(() => {});
      }
    };
  })().catch(error=>{acquiring=undefined;throw error;});
  return {...backend,async embed(kind,inputs,signal){
    if(closed)throw new EmbeddingError('closed');
    await acquire();
    if(closed||signal.aborted)throw new EmbeddingError(closed?'closed':'cancelled');
    return backend.embed(kind,inputs,signal);
  },async close(){
    closed=true;
    await acquiring?.catch(()=>{});
    // Releasing before native exit could admit a second memory-heavy session.
    await backend.close?.();
    await release?.();release=undefined;
  }};
}
