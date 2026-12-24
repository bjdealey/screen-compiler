// TypeScript for the API, loaded with `require`. The package is CommonJS and names no module type,
// so an `import` of it makes Node parse all 9 MB of it to tell what it is and then lex it again
// for its export names. Every pool worker loads it afresh, and a waiting export sits through
// that (#145).
import { createRequire } from 'node:module';

export default createRequire(import.meta.url)('typescript');
