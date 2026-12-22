import { Worker } from 'node:worker_threads';
import { LIMITS } from '@screen-compiler/shared';
import { ApiFailure } from '../errors.ts';
import type { JobMessage, ResultMessage } from './worker.ts';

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
  dead: boolean;
  job?: Queued & { id: number; timer: NodeJS.Timeout };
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
 * with 503 WORK_LIMIT_EXCEEDED and is replaced.
 */
export class WorkerPool {
  readonly limits: Readonly<Required<Omit<PoolOptions, 'handlers'>>>;
  private readonly handlers: string;

  private readonly slots = new Set<Slot>();
  private readonly queue: Queued[] = [];
  private readonly clients = new Set<string>();
  private nextId = 1;
  private closed = false;

  constructor(options: PoolOptions = {}) {
    this.limits = {
      size: options.size ?? LIMITS.maxRunningJobs,
      maxQueued: options.maxQueued ?? LIMITS.maxQueuedJobs,
      timeoutMs: options.timeoutMs ?? LIMITS.workLimitMs,
      heapMb: options.heapMb ?? LIMITS.workerHeapMb,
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
   * the job's worker is stopped. Any other rejection is a bug in the job.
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
      if (!slot && this.slots.size < this.limits.size) slot = this.spawn();
      if (!slot) return;
      const next = this.queue.shift();
      if (next) this.dispatch(slot, next);
    }
  }

  private spawn(): Slot {
    const worker = new Worker(WORKER_FILE, {
      workerData: { handlers: this.handlers },
      resourceLimits: { maxOldGenerationSizeMb: this.limits.heapMb },
    });
    worker.unref(); // an idle worker never keeps the server alive
    const slot: Slot = { worker, dead: false };
    worker.on('message', (message: ResultMessage) => this.onMessage(slot, message));
    worker.on('error', (error: Error & { code?: string }) => {
      this.lose(slot, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash');
    });
    worker.on('exit', () => this.lose(slot, 'crash'));
    this.slots.add(slot);
    return slot;
  }

  private dispatch(slot: Slot, job: Queued): void {
    const id = this.nextId++;
    const timer = setTimeout(() => this.lose(slot, 'time'), this.limits.timeoutMs);
    slot.job = { ...job, id, timer };
    const message: JobMessage = { id, kind: job.kind, payload: job.payload };
    slot.worker.postMessage(message);
  }

  private onMessage(slot: Slot, message: ResultMessage): void {
    const job = slot.job;
    if (!job || job.id !== message.id) return;
    clearTimeout(job.timer);
    slot.job = undefined;
    this.clients.delete(job.clientKey);
    if (message.ok) job.resolve(message.result);
    else job.reject(new Error(message.message));
    this.pump();
  }

  /** The worker hit a limit or died: fail its job, drop it and start another. */
  private lose(slot: Slot, reason: WorkLimitReason): void {
    if (slot.dead) return;
    slot.dead = true;
    this.slots.delete(slot);
    void slot.worker.terminate();
    const job = slot.job;
    slot.job = undefined;
    if (job) {
      clearTimeout(job.timer);
      this.clients.delete(job.clientKey);
      job.reject(workLimit(reason));
    }
    if (!this.closed) {
      this.spawn(); // the replacement, ready before the next job asks for it
      this.pump();
    }
  }
}
