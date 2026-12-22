import { Worker } from 'node:worker_threads';
import { LIMITS } from '@screen-compiler/shared';
import { ApiFailure } from '../errors.ts';
import type { JobMessage, WorkerMessage } from './run.ts';

export type WorkLimitReason = 'time' | 'memory' | 'crash';

export interface PoolOptions {
  /** Most jobs running at once. */
  size?: number;
  /** Most jobs waiting, across all clients. */
  maxQueued?: number;
  /** A job running longer than this is stopped by terminating its worker. */
  timeoutMs?: number;
  /** Each worker's old-generation heap cap. */
  heapMb?: number;
  /**
   * After a worker dies before it is ready, no worker is started for this long (doubling on each
   * further startup failure up to `maxBackoffMs`), and jobs that find no worker fail at once.
   */
  startupBackoffMs?: number;
  maxBackoffMs?: number;
  /** The module whose `handlers` export the workers run. */
  handlers?: URL;
}

interface Queued {
  clientKey: string;
  kind: string;
  payload: unknown;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

interface Slot {
  worker: Worker;
  /** The handlers are loaded and the worker has said so. */
  ready: boolean;
  dead: boolean;
  job?: Queued & { id: number; timer?: NodeJS.Timeout };
}

const WORKER_FILE = new URL('./worker.ts', import.meta.url);
const DEFAULT_HANDLERS = new URL('./handlers.ts', import.meta.url);

function clientBusy(): ApiFailure {
  return new ApiFailure(
    'CLIENT_BUSY',
    'You already have a request being worked on. Please wait for it to finish.',
    undefined,
    { 'Retry-After': '2' },
  );
}

function serverBusy(): ApiFailure {
  return new ApiFailure(
    'SERVER_BUSY',
    'The server is busy. Please try again in a few seconds.',
    undefined,
    { 'Retry-After': '5' },
  );
}

function startupFailure(): Error {
  return new Error('The job workers failed to start.');
}

function workLimit(reason: WorkLimitReason): ApiFailure {
  return new ApiFailure(
    'WORK_LIMIT_EXCEEDED',
    'This request needed more time or memory than the server allows.',
    { reason },
  );
}

/**
 * Runs jobs in worker_threads workers: at most `size` at once and `maxQueued` waiting, and one
 * per client. A worker that passes the time limit, runs out of memory or exits fails its job
 * with 503 WORK_LIMIT_EXCEEDED.
 *
 * Each worker runs one job and is then stopped, so no state survives from one client's job to
 * the next. Workers start when a job needs one, never ahead of it. A worker that dies before it
 * is ready is a broken server, not a client's job being too big: its job and the waiting jobs
 * fail with a plain Error (a 500), and no worker is started again until a backoff has passed.
 */
export class WorkerPool {
  readonly limits: Readonly<Required<Omit<PoolOptions, 'handlers'>>>;
  /** Workers started so far, for tests and metrics. */
  spawned = 0;
  private readonly handlers: string;

  private readonly slots = new Set<Slot>();
  private readonly queue: Queued[] = [];
  private readonly clients = new Set<string>();
  private nextId = 1;
  private closed = false;
  private startupFailures = 0;
  private noSpawnUntil = 0;

  constructor(options: PoolOptions = {}) {
    this.limits = {
      size: options.size ?? LIMITS.maxRunningJobs,
      maxQueued: options.maxQueued ?? LIMITS.maxQueuedJobs,
      timeoutMs: options.timeoutMs ?? LIMITS.workLimitMs,
      heapMb: options.heapMb ?? LIMITS.workerHeapMb,
      startupBackoffMs: options.startupBackoffMs ?? 1_000,
      maxBackoffMs: options.maxBackoffMs ?? 30_000,
    };
    this.handlers = (options.handlers ?? DEFAULT_HANDLERS).href;
  }

  /** Jobs running now, and jobs waiting. */
  get load(): { running: number; queued: number } {
    let running = 0;
    for (const slot of this.slots) if (slot.job) running += 1;
    return { running, queued: this.queue.length };
  }

  /**
   * Runs one job. Rejects with 429 CLIENT_BUSY when this client already has a job running or
   * waiting, with 503 SERVER_BUSY when the queue is full, and with 503 WORK_LIMIT_EXCEEDED when
   * the job's worker is stopped. Any other rejection is a bug in the job, or a server whose
   * workers cannot start.
   */
  run<T = unknown>(clientKey: string, kind: string, payload: unknown): Promise<T> {
    if (this.closed) return Promise.reject(new Error('The worker pool is closed.'));
    if (this.clients.has(clientKey)) return Promise.reject(clientBusy());
    if (this.load.running >= this.limits.size && this.queue.length >= this.limits.maxQueued) {
      return Promise.reject(serverBusy());
    }
    this.clients.add(clientKey);
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ clientKey, kind, payload, resolve: resolve as Queued['resolve'], reject });
      this.pump();
    });
  }

  /** Stops every worker and fails what hasn't finished. */
  async close(): Promise<void> {
    this.closed = true;
    const failure = new Error('The worker pool is closed.');
    for (const job of this.queue.splice(0)) job.reject(failure);
    const stopping: Promise<number>[] = [];
    for (const slot of this.slots) {
      slot.dead = true;
      if (slot.job) {
        clearTimeout(slot.job.timer);
        slot.job.reject(failure);
        slot.job = undefined;
      }
      stopping.push(slot.worker.terminate());
    }
    this.slots.clear();
    this.clients.clear();
    await Promise.all(stopping);
  }

  private pump(): void {
    while (this.queue.length > 0) {
      let slot = [...this.slots].find((s) => !s.job && !s.dead);
      if (!slot && this.slots.size < this.limits.size && Date.now() >= this.noSpawnUntil) {
        slot = this.spawn();
      }
      if (!slot) {
        // Nothing can ever take these jobs: no worker exists and none may start yet.
        if (this.slots.size === 0) this.failQueued(startupFailure());
        return;
      }
      const next = this.queue.shift();
      if (next) this.dispatch(slot, next);
    }
  }

  private spawn(): Slot {
    this.spawned += 1;
    const worker = new Worker(WORKER_FILE, {
      workerData: { handlers: this.handlers },
      resourceLimits: { maxOldGenerationSizeMb: this.limits.heapMb },
    });
    worker.unref(); // an idle worker never keeps the server alive
    const slot: Slot = { worker, ready: false, dead: false };
    worker.on('message', (message: WorkerMessage) => this.onMessage(slot, message));
    worker.on('error', (error: Error & { code?: string }) => {
      this.lose(slot, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash');
    });
    worker.on('exit', () => this.lose(slot, 'crash'));
    this.slots.add(slot);
    return slot;
  }

  private dispatch(slot: Slot, job: Queued): void {
    slot.job = { ...job, id: this.nextId++ };
    // The time limit counts from when the worker can work, not from when it loaded its modules.
    if (slot.ready) this.startTimer(slot);
    const message: JobMessage = { id: slot.job.id, kind: job.kind, payload: job.payload };
    slot.worker.postMessage(message);
  }

  private startTimer(slot: Slot): void {
    if (!slot.job) return;
    slot.job.timer = setTimeout(() => this.lose(slot, 'time'), this.limits.timeoutMs);
  }

  private onMessage(slot: Slot, message: WorkerMessage): void {
    if (slot.dead) return;
    if ('ready' in message) {
      slot.ready = true;
      this.startupFailures = 0;
      this.noSpawnUntil = 0;
      this.startTimer(slot);
      return;
    }
    const job = slot.job;
    if (!job || job.id !== message.id) return;
    clearTimeout(job.timer);
    slot.job = undefined;
    this.clients.delete(job.clientKey);
    this.retire(slot);
    if (message.ok) job.resolve(message.result);
    else job.reject(new Error(message.message));
    this.pump();
  }

  /** Stops a worker that has done its job, so the next job starts with nothing left over. */
  private retire(slot: Slot): void {
    slot.dead = true;
    this.slots.delete(slot);
    void slot.worker.terminate();
  }

  /**
   * The worker hit a limit or died: fail its job and drop it. The next job that needs a worker
   * starts one; none is started here, so a worker that dies over and over cannot loop.
   */
  private lose(slot: Slot, reason: WorkLimitReason): void {
    if (slot.dead) return;
    const job = slot.job;
    slot.job = undefined;
    this.retire(slot);
    if (job) {
      clearTimeout(job.timer);
      this.clients.delete(job.clientKey);
    }
    if (!slot.ready) {
      // Died while starting: the handlers module fails to load, or the thread could not start.
      this.startupFailures += 1;
      const backoff = Math.min(
        this.limits.startupBackoffMs * 2 ** (this.startupFailures - 1),
        this.limits.maxBackoffMs,
      );
      this.noSpawnUntil = Date.now() + backoff;
      job?.reject(startupFailure());
      this.failQueued(startupFailure(), true);
    } else {
      job?.reject(workLimit(reason));
    }
    if (!this.closed) this.pump();
  }

  /** Fails every waiting job, but only when no live worker could still take them. */
  private failQueued(failure: Error, onlyIfNoWorker = false): void {
    if (onlyIfNoWorker && this.slots.size > 0) return;
    for (const queued of this.queue.splice(0)) {
      this.clients.delete(queued.clientKey);
      queued.reject(failure);
    }
  }
}
