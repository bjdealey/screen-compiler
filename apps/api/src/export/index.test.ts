import { exportRequestSchema } from '@screen-compiler/shared';
import { describe, expect, test } from 'vitest';
import { exportScreen, WARM_UP_EXPORT, warmUpExport } from './index.ts';

describe('the warm-up export', () => {
  test('is a valid request for a one-file project', () => {
    expect(exportRequestSchema.parse(WARM_UP_EXPORT)).toEqual(WARM_UP_EXPORT);
    expect(WARM_UP_EXPORT.files).toHaveLength(1);
  });

  // A warm-up that fails or warns would still run, but a clean one runs the whole path a real
  // export takes: the component is found, its props fit, and the file type-checks.
  test('exports cleanly, with the props it sets', async () => {
    const response = await exportScreen(WARM_UP_EXPORT);

    expect(response.diagnostics).toEqual([]);
    expect(response.code).toContain(
      '<WarmUp title={"Warm up"} count={1} open={true} tone={"loud"}>',
    );
  }, 20_000);

  test('takes three steps, the analysis, the screen file and the check, then returns the export', async () => {
    const steps = warmUpExport();

    expect(await steps.next()).toEqual({ done: false, value: undefined });
    expect(await steps.next()).toEqual({ done: false, value: undefined });
    const last = await steps.next();

    expect(last.done).toBe(true);
    expect(last.value).toEqual(await exportScreen(WARM_UP_EXPORT));
  }, 20_000);
});
