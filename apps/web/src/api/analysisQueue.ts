export interface AnalysisQueueOptions<Input, Result> {
  /** Does the work for one change. */
  run: (input: Input) => Promise<Result>;
  /** Gets the result of the latest change only. */
  onResult: (result: Result, input: Input) => void;
  /** Gets the error when `run` rejects for the latest change. */
  onError: (error: unknown, input: Input) => void;
}

export interface AnalysisQueue<Input> {
  /** Asks for an analysis of this change. */
  submit: (input: Input) => void;
  /** True while a request is running or one is waiting. */
  busy: () => boolean;
}

/**
 * Runs one request at a time. While one runs, only the latest change waits behind it, and a
 * reply to a request that a newer change has replaced is ignored.
 */
export function createAnalysisQueue<Input, Result>(
  options: AnalysisQueueOptions<Input, Result>,
): AnalysisQueue<Input> {
  let running = false;
  let waiting: { input: Input } | null = null;
  let latest = 0; // the number of the newest change submitted

  function start(input: Input, number: number) {
    running = true;
    let outcome: Promise<void>;
    try {
      outcome = options.run(input).then(
        (result) => {
          if (number === latest) options.onResult(result, input);
        },
        (error: unknown) => {
          if (number === latest) options.onError(error, input);
        },
      );
    } catch (error) {
      outcome = Promise.resolve().then(() => {
        if (number === latest) options.onError(error, input);
      });
    }
    void outcome.finally(next);
  }

  function next() {
    running = false;
    if (waiting) {
      const { input } = waiting;
      waiting = null;
      start(input, latest);
    }
  }

  return {
    submit(input) {
      latest += 1;
      if (running) {
        waiting = { input };
        return;
      }
      start(input, latest);
    },
    busy: () => running || waiting !== null,
  };
}
