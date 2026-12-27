import { Worker } from 'node:worker_threads';
import { LIMITS } from '@screen-compiler/shared';
import { ApiFailure } from '../errors.ts';
import type { IdleMessage, JobMessage, WorkerData, WorkerMessage } from './run.ts';

export type WorkLimitReason = 'time' | 'memory' | 'crash';

export interface PoolOptions {
  /** Most jobs running at once, and the number of workers kept ready. */
  size?: number;
  /** Most jobs waiting, across all clients. */
  maxQueued?: number;
  /** A job running longer than this is stopped by terminating its worker. */
  timeoutMs?: number;
  /** Each worker's old-generation heap cap. */
  heapMb?: number;
  /** Each worker's young-generation heap cap. */
  youngHeapMb?: number;
  /** The memory each worker's compiled code may take. */
  codeRangeMb?: number;
  /**
   * A worker that has not said it is ready this long after it was spawned (its handlers module
   * never finishes loading) is stopped and counts as a startup failure.
   */
  startupTimeoutMs?: number;
  /**
   * After a worker dies or is stopped before it has done any work, no worker is started for this
   * long (doubling on each further such failure up to `maxBackoffMs`), and jobs that find no
   * worker fail at once.
   */
  startupBackoffMs?: number;
  maxBackoffMs?: number;
  /**
   * How long the pool must have had no job running or waiting before it tells its ready workers
   * they are idle, so a client's next request, sent as its last one is answered, doesn't find a
   * warm-up under way.
   */
  idleDelayMs?: number;
  /** The module whose `handlers` export the workers run. */
  handlers?: URL;
  /**
   * Called with `WORKER_CRASHED` when a worker that had said it was ready dies (an uncaught error
   * or an exit), with or without a job: a server bug, not the request's doing. Never with what the
   * worker threw, which can quote uploaded input.
   */
  onCrash?: (message: string) => void;
}

/** What `onCrash` is told: fixed text. */
export const WORKER_CRASHED = 'A job worker stopped unexpectedly.';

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
  /** The worker has been told it is idle, and may be warming up. */
  toldIdle: boolean;
  dead: boolean;
  /** The startup deadline: set at spawn, cleared when the worker is ready or gone. */
  startupTimer?: NodeJS.Timeout;
  job?: Queued & { id: number; timer?: NodeJS.Timeout };
}

const WORKER_FILE = new URL('./worker.ts', import.meta.url);
const DEFAULT_HANDLERS = new URL('./handlers.ts', import.meta.url);

/**
 * How long no worker is started after the `failures`-th startup failure in a row (1 for the
 * first): `base`, doubling with each further failure, never more than `cap`.
 */
export function backoffMs(failures: number, base: number, cap: number): number {
  // 2 ** 1024 is Infinity, and 0 * Infinity is NaN: stop doubling well before either.
  const doublings = Math.min(Math.max(failures - 1, 0), 30);
  return Math.min(base * 2 ** doublings, cap);
}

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
 * with 503 WORK_LIMIT_EXCEEDED, as does a job whose answer is too large to send (reason
 * 'memory').
 *
 * The pool keeps `size` workers started ahead of any job, so a request doesn't pay for loading
 * the handlers. Each worker runs one job and is then stopped, so no state survives from one
 * client's job to the next, and a replacement starts (an idle one, waiting for the next job) as
 * soon as the stopped thread has exited. Until then the thread still holds its heap, so it counts
 * as one of the `size`: there are never more compilers in memory than that. A job can still follow
 * another faster than a replacement gets ready, and then it waits for one, so every worker started
 * after the first has been ready is told it is a replacement, to load only what a job can't do
 * without before it says it is ready (see handlers.ts). A worker that is ready with no job is told
 * it is idle, and warms up further until a job arrives; one handed a job first is never told.
 *
 * A worker that dies or hangs before it is ready, or dies without a job, is a broken server, not
 * a client's job being too big: its job fails with a plain Error (a 500), the waiting jobs fail
 * when no worker is left, and no worker is started again until a backoff has passed. When it has,
 * the missing workers start without waiting for a job to ask.
 */
export class WorkerPool {
  readonly limits: Readonly<Required<Omit<PoolOptions, 'handlers' | 'onCrash'>>>;
  /** Workers started so far, for tests and metrics. */
  spawned = 0;
  private readonly handlers: string;
  private readonly onCrash?: (message: string) => void;

  private readonly slots = new Set<Slot>();
  private readonly queue: Queued[] = [];
  private readonly clients = new Set<string>();
  private nextId = 1;
  private closed = false;
  private hasBeenReady = false;
  private startupFailures = 0;
  private noSpawnUntil = 0;
  /** Starts the workers that are missing once a backoff has passed; at most one is ever set. */
  private retryTimer?: NodeJS.Timeout;
  /** Tells the ready workers they are idle once the pool has been quiet for `idleDelayMs`. */
  private idleTimer?: NodeJS.Timeout;

  constructor(options: PoolOptions = {}) {
    this.limits = {
      size: options.size ?? LIMITS.maxRunningJobs,
      maxQueued: options.maxQueued ?? LIMITS.maxQueuedJobs,
      timeoutMs: options.timeoutMs ?? LIMITS.workLimitMs,
      heapMb: options.heapMb ?? LIMITS.workerHeapMb,
      youngHeapMb: options.youngHeapMb ?? LIMITS.workerYoungHeapMb,
      codeRangeMb: options.codeRangeMb ?? LIMITS.workerCodeRangeMb,
      startupTimeoutMs: options.startupTimeoutMs ?? 10_000,
      startupBackoffMs: options.startupBackoffMs ?? 1_000,
      maxBackoffMs: options.maxBackoffMs ?? 30_000,
      idleDelayMs: options.idleDelayMs ?? 250,
    };
    this.handlers = (options.handlers ?? DEFAULT_HANDLERS).href;
    this.onCrash = options.onCrash;
    this.pump();
  }

  /** Jobs running now, and jobs waiting. */
  get load(): { running: number; queued: number } {
    let running = 0;
    for (const slot of this.slots) if (slot.job) running += 1;
    return { running, queued: this.queue.length };
  }

  /** Threads that exist now: ready, starting or still exiting. Never more than `size`. */
  get workers(): number {
    return this.slots.size;
  }

  /** True while all `size` workers have loaded their handlers and can take a job (for /healthz). */
  get warm(): boolean {
    if (this.closed || this.slots.size < this.limits.size) return false;
    for (const slot of this.slots) if (slot.dead || !slot.ready) return false;
    return true;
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
    // However many jobs are running (workers can be missing while they back off), no more than
    // maxQueued wait.
    if (this.queue.length >= this.limits.maxQueued) return Promise.reject(serverBusy());
    this.clients.add(clientKey);
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ clientKey, kind, payload, resolve: resolve as Queued['resolve'], reject });
      this.pump();
    });
  }

  /** Stops every worker and fails what hasn't finished. */
  async close(): Promise<void> {
    this.closed = true;
    this.clearRetry();
    clearTimeout(this.idleTimer);
    const failure = new Error('The worker pool is closed.');
    for (const job of this.queue.splice(0)) job.reject(failure);
    const stopping: Promise<number>[] = [];
    for (const slot of this.slots) {
      slot.dead = true;
      clearTimeout(slot.startupTimer);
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

  /** Brings the pool up to `size` workers, hands waiting jobs to idle ones, fails what can't run. */
  private pump(): void {
    if (this.closed) return;
    this.fill();
    while (this.queue.length > 0) {
      const slot = [...this.slots].find((s) => !s.job && !s.dead);
      if (!slot) break;
      const next = this.queue.shift();
      if (next) this.dispatch(slot, next);
    }
    // Nothing can ever take these jobs: no worker exists and none may start yet.
    if (this.queue.length > 0 && this.slots.size === 0) this.failQueued(startupFailure());
    this.offerIdle();
  }

  /**
   * Once no job has been running or waiting for `idleDelayMs`, tells each worker that is ready
   * with no job that it is idle (once), so it can warm up. Never beside a job: on a host with few
   * CPUs, a warm-up slows the job on the other worker down. A worker handed a job first is never
   * told.
   */
  private offerIdle(): void {
    const quiet = this.queue.length === 0 && this.load.running === 0;
    if (!quiet || this.closed) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
      return;
    }
    const untold = [...this.slots].some((slot) => slot.ready && !slot.dead && !slot.toldIdle);
    if (!untold || this.idleTimer) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      for (const slot of this.slots) {
        if (!slot.ready || slot.dead || slot.job || slot.toldIdle) continue;
        slot.toldIdle = true;
        slot.worker.postMessage({ idle: true } satisfies IdleMessage);
      }
    }, this.limits.idleDelayMs);
    // A pending warm-up never keeps the server alive.
    this.idleTimer.unref();
  }

  /** Starts workers up to `size`, unless a startup failure has put them in backoff. */
  private fill(): void {
    while (this.slots.size < this.limits.size && Date.now() >= this.noSpawnUntil) {
      try {
        this.spawn();
      } catch {
        // The thread could not be created at all.
        this.noteStartupFailure();
        return;
      }
    }
  }

  private spawn(): Slot {
    const worker = new Worker(WORKER_FILE, {
      workerData: {
        handlers: this.handlers,
        replacement: this.hasBeenReady,
      } satisfies WorkerData,
      resourceLimits: {
        maxOldGenerationSizeMb: this.limits.heapMb,
        maxYoungGenerationSizeMb: this.limits.youngHeapMb,
        codeRangeSizeMb: this.limits.codeRangeMb,
      },
    });
    this.spawned += 1;
    const slot: Slot = { worker, ready: false, toldIdle: false, dead: false };
    worker.on('message', (message: WorkerMessage) => this.onMessage(slot, message));
    worker.on('error', (error: Error & { code?: string }) => {
      this.lose(slot, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash');
    });
    worker.on('exit', () => {
      // Does nothing for a worker the pool stopped itself.
      this.lose(slot, 'crash');
      // Its memory is free now, so its place is too.
      this.slots.delete(slot);
      this.pump();
    });
    // An idle worker never keeps the server alive. This has to follow the listeners: adding the
    // 'message' one refs the worker's port again.
    worker.unref();
    // A handlers module that never finishes loading would otherwise hold this slot for ever.
    slot.startupTimer = setTimeout(() => this.lose(slot, 'crash'), this.limits.startupTimeoutMs);
    slot.startupTimer.unref();
    this.slots.add(slot);
    return slot;
  }

  private dispatch(slot: Slot, job: Queued): void {
    slot.job = { ...job, id: this.nextId++ };
    // The time limit counts from when the worker can work, not from when it loaded its modules.
    if (slot.ready) this.startJobTimer(slot);
    const message: JobMessage = { id: slot.job.id, kind: job.kind, payload: job.payload };
    try {
      slot.worker.postMessage(message);
      // A job does hold the process until it is answered. Its worker may still be starting, and
      // the startup timer alone would not.
      slot.worker.ref();
    } catch {
      // The payload can't be sent (it isn't cloneable). The worker is untouched and stays free.
      clearTimeout(slot.job.timer);
      slot.job = undefined;
      this.clients.delete(job.clientKey);
      job.reject(new Error('The job could not be sent to a worker.'));
    }
  }

  private startJobTimer(slot: Slot): void {
    if (!slot.job) return;
    slot.job.timer = setTimeout(() => this.lose(slot, 'time'), this.limits.timeoutMs);
  }

  private onMessage(slot: Slot, message: WorkerMessage): void {
    if (slot.dead) return;
    if ('ready' in message) {
      slot.ready = true;
      this.hasBeenReady = true;
      clearTimeout(slot.startupTimer);
      this.startJobTimer(slot);
      this.offerIdle();
      return;
    }
    const job = slot.job;
    if (!job || job.id !== message.id) return;
    clearTimeout(job.timer);
    slot.job = undefined;
    this.clients.delete(job.clientKey);
    // A worker that did a job works: the pool's startup trouble, if any, is over.
    this.startupFailures = 0;
    this.noSpawnUntil = 0;
    this.clearRetry();
    this.retire(slot);
    if (message.ok) job.resolve(message.result);
    else job.reject(message.tooLarge ? workLimit('memory') : new Error(message.message));
    this.pump();
  }

  /**
   * Stops a worker that has done its job, so the next job starts with nothing left over. It keeps
   * its place until it has exited (see `spawn`).
   */
  private retire(slot: Slot): void {
    slot.dead = true;
    clearTimeout(slot.startupTimer);
    // This also refs the worker, so the process waits for the exit that lets a waiting job start.
    void slot.worker.terminate();
  }

  /**
   * The worker hit a limit, died or never got ready: fail its job and stop it. A replacement
   * starts once it has exited, unless it had not done any work (see `noteStartupFailure`).
   */
  private lose(slot: Slot, reason: WorkLimitReason): void {
    if (slot.dead) return;
    const job = slot.job;
    slot.job = undefined;
    this.retire(slot);
    // A time or memory limit is the request's doing; a worker that never got ready is a startup
    // failure, which fails its job with a 500 that is reported already.
    if (reason === 'crash' && slot.ready) this.onCrash?.(WORKER_CRASHED);
    if (job) {
      clearTimeout(job.timer);
      this.clients.delete(job.clientKey);
    }
    if (slot.ready && job) {
      job.reject(workLimit(reason));
    } else {
      // Died or hung while starting (the handlers module fails to load, never finishes loading,
      // or the thread could not start), or died idle: a broken server, not a client's job.
      this.noteStartupFailure();
      job?.reject(startupFailure());
    }
    this.pump();
  }

  /** Counts a failure and stops new workers for a while, doubling each time up to the cap. */
  private noteStartupFailure(): void {
    this.startupFailures += 1;
    this.noSpawnUntil =
      Date.now() +
      backoffMs(this.startupFailures, this.limits.startupBackoffMs, this.limits.maxBackoffMs);
    this.scheduleRetry();
  }

  /**
   * Nothing else starts workers while the pool is idle, so when the backoff ends the pool brings
   * itself back up to `size`: without this, one failed start at boot would leave /healthz at 503
   * until a request happened to arrive. The timer never keeps the server alive.
   */
  private scheduleRetry(): void {
    this.clearRetry();
    if (this.closed) return;
    const timer = setTimeout(
      () => {
        if (this.retryTimer !== timer) return;
        this.retryTimer = undefined;
        // A timer can fire a hair before Date.now() reaches the deadline: wait out the rest.
        if (Date.now() < this.noSpawnUntil) this.scheduleRetry();
        else this.pump();
      },
      Math.max(0, this.noSpawnUntil - Date.now()),
    );
    timer.unref();
    this.retryTimer = timer;
  }

  private clearRetry(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private failQueued(failure: Error): void {
    for (const queued of this.queue.splice(0)) {
      this.clients.delete(queued.clientKey);
      queued.reject(failure);
    }
  }
}
