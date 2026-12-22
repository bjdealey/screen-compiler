import { describe, expect, test } from 'vitest';
import { createAnalysisQueue } from './analysisQueue.ts';

interface Pending {
  input: string;
  resolve: (value: string) => void;
  reject: (error: unknown) => void;
}

function setup() {
  const started: Pending[] = [];
  const results: string[] = [];
  const errors: unknown[] = [];
  const queue = createAnalysisQueue<string, string>({
    run: (input) =>
      new Promise<string>((resolve, reject) => {
        started.push({ input, resolve, reject });
      }),
    onResult: (result) => results.push(result),
    onError: (error) => errors.push(error),
  });
  return { queue, started, results, errors };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createAnalysisQueue', () => {
  test('runs the first change at once and delivers its result', async () => {
    const { queue, started, results } = setup();
    queue.submit('a');
    expect(started.map((s) => s.input)).toEqual(['a']);
    expect(queue.busy()).toBe(true);
    started[0]!.resolve('A');
    await tick();
    expect(results).toEqual(['A']);
    expect(queue.busy()).toBe(false);
  });

  test('runs one request at a time and keeps only the latest change waiting', async () => {
    const { queue, started, results } = setup();
    queue.submit('a');
    queue.submit('b');
    queue.submit('c');
    expect(started.map((s) => s.input)).toEqual(['a']);

    started[0]!.resolve('A');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['a', 'c']);

    started[1]!.resolve('C');
    await tick();
    expect(started.map((s) => s.input)).toEqual(['a', 'c']);
    expect(results).toEqual(['C']);
    expect(queue.busy()).toBe(false);
  });

  test('ignores the reply to an older request', async () => {
    const { queue, started, results } = setup();
    queue.submit('a');
    queue.submit('b');
    started[0]!.resolve('A');
    await tick();
    expect(results).toEqual([]);
  });

  test('delivers the reply of a running request when nothing newer was submitted', async () => {
    const { queue, started, results } = setup();
    queue.submit('a');
    started[0]!.resolve('A');
    await tick();
    queue.submit('b');
    started[1]!.resolve('B');
    await tick();
    expect(results).toEqual(['A', 'B']);
  });

  test('reports an error for the latest request and still runs what waits', async () => {
    const { queue, started, results, errors } = setup();
    queue.submit('a');
    started[0]!.reject(new Error('boom'));
    await tick();
    expect(errors).toHaveLength(1);

    queue.submit('b');
    queue.submit('c');
    started[1]!.reject(new Error('stale'));
    await tick();
    expect(errors).toHaveLength(1);
    expect(started.map((s) => s.input)).toEqual(['a', 'b', 'c']);
    started[2]!.resolve('C');
    await tick();
    expect(results).toEqual(['C']);
  });

  test('treats a run that throws at once as an error', async () => {
    const errors: unknown[] = [];
    const queue = createAnalysisQueue<string, string>({
      run: () => {
        throw new Error('sync');
      },
      onResult: () => {},
      onError: (error) => errors.push(error),
    });
    queue.submit('a');
    await tick();
    expect(errors).toHaveLength(1);
    expect(queue.busy()).toBe(false);
  });
});
