import { z } from 'zod';

// The editor's Content Security Policy has no 'unsafe-eval'. Zod's JIT finds that out by trying
// `new Function` when an object schema is built, and the browser reports the try even though Zod
// catches it. Import this first in every module that builds a schema. https://zod.dev
z.config({ jitless: true });
