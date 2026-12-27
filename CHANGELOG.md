# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-27

### Added

- Set the Sentry DSN in sentry.config.json (#105) (#141)
- Build the editor design on coss ui (#116 to #124) (#127)
- End-to-end: build, export and keep a screen (#45) (#99)
- Add the staging specs for API timing, smoke and accessibility (#46) (#96)
- Export a screen from the editor with Download and Copy (#43) (#97)
- Serve POST /api/export through the worker pool (#20) (#95)
- Serve POST /api/analyze through the worker pool, with /healthz readiness (#16) (#93)
- Run jobs in a bounded worker_threads pool (#9) (#84)
- Check fixture exports against the clean preview by screenshot, in CI (#44) (#90)
- Drag components and nodes onto the canvas (#34) (#89)
- Keep instances in step when a re-analysis changes components (#40) (#88)
- Size, scale and select on the canvas through an overlay (#32) (#87)
- Upload folders, files and pasted source into a target folder (#39) (#79)
- Serve the editor and preview with their security headers (#26) (#83)
- Keep uploaded content out of logs and Sentry (#8) (#86)
- Prove each fixture export renders the same markup as its clean preview (#30) (#85)
- Download, open and start a new project (#42) (#81)
- Apply uploaded CSS and Tailwind in the preview frame (#28) (#67)
- Host the preview in a sandboxed frame that's replaced when it navigates (#31) (#73)
- Answer /api/* with the documented errors, contract header and request limits (#7) (#58)
- Type-check exports and prove every fixture screen compiles (#19) (#82)
- Save the project to IndexedDB, with one editing tab (#41) (#77)
- Enforce coverage and bundle-size budgets in CI (#2) (#49)
- Build a default value for each prop from its type (#13) (#74)
- Show and rearrange the tree in a keyboard-operable layers panel (#36) (#78)
- Edit the selected node in the inspector (#35) (#75)
- Edit the project's settings (#38) (#72)
- List files and components in the library (#33) (#71)
- Create, rename, duplicate, delete and switch screens (#37) (#70)
- Read each component's props and their kinds (#12) (#69)
- Render the screen tree in the preview frame and report node boxes (#29) (#68)
- Lay out the editor and run analysis when files change (#24) (#66)
- Compile uploaded modules to CommonJS with resolved imports (#14) (#65)
- Evaluate compiled modules in the preview frame (#27) (#61)
- Find the exported components in uploaded files (#11) (#64)
- Scope CSS modules and mark CSS references with lightningcss (#15) (#63)
- Hold the project in an editor store with undo and redo (#23) (#62)
- Assemble a formatted screen file with its imports (#18) (#60)
- Add the preview frame entry and its postMessage protocol (#25) (#55)
- Resolve app paths, uploads and imports in shared (#5) (#57)
- Generate a screen's JSX from its layout tree (#17) (#56)
- Call the API from the editor with retries and an analysis queue (#21) (#54)
- Define the analysis and HTTP API contract in shared (#4) (#53)
- Edit a screen's layout tree with pure operations (#22) (#52)
- Serialize, parse and limit-check project files in shared (#6) (#51)
- Add the fixture components every check runs against (#10) (#50)
- Define the project model and its zod schemas in shared (#3) (#48)

### Fixed

- report crashed job workers to Sentry (#160) (#162)
- report coss registry download failures to Sentry (#159) (#161)
- warm up replacement workers while they wait, so exports stay within 1.5 s (#157) (#158)
- rate-limit an IPv6 client by its /64 (#153) (#155)
- send HSTS and stop serving source maps (#152) (#154)
- report preview package load failures to Sentry (#146) (#149)
- Keep back-to-back exports within 1.5 s on staging (#145) (#148)
- let browsers keep the content-hashed /assets/ files for a year (#144)
- Create a Sentry release and upload the web source maps for each develop build (#107) (#142)
- Give preview.html an empty data: icon so opening it in Firefox logs no CSP error (#113) (#114)
- Turn off Zod's eval probe so the editor loads with no CSP violation (#111) (#112)
- Keep the API's resident memory under 512 MB by bounding each analysis worker's whole heap and its replacement (#104) (#110)
- Report the editor's unexpected failures to Sentry and add an editor error boundary (#103) (#108)
- Add a gated /api/debug-sentry route that throws a test error (#102) (#106)
- save a change made as the editor appears (#100) (#101)
- Make node apps/api/src/index.ts start: shared's extensionless imports fail under Node (#59) (#80)

### Changed

- Preview coss ui components, and add the files they need (#139)
- Merge pull request #125 from bjdealey/claude/funny-clarke-ey964z

## [0.1.0] - 2026-12-24

### Added

- Set the Sentry DSN in sentry.config.json (#105) (#141)
- Build the editor design on coss ui (#116 to #124) (#127)
- End-to-end: build, export and keep a screen (#45) (#99)
- Add the staging specs for API timing, smoke and accessibility (#46) (#96)
- Export a screen from the editor with Download and Copy (#43) (#97)
- Serve POST /api/export through the worker pool (#20) (#95)
- Serve POST /api/analyze through the worker pool, with /healthz readiness (#16) (#93)
- Run jobs in a bounded worker_threads pool (#9) (#84)
- Check fixture exports against the clean preview by screenshot, in CI (#44) (#90)
- Drag components and nodes onto the canvas (#34) (#89)
- Keep instances in step when a re-analysis changes components (#40) (#88)
- Size, scale and select on the canvas through an overlay (#32) (#87)
- Upload folders, files and pasted source into a target folder (#39) (#79)
- Serve the editor and preview with their security headers (#26) (#83)
- Keep uploaded content out of logs and Sentry (#8) (#86)
- Prove each fixture export renders the same markup as its clean preview (#30) (#85)
- Download, open and start a new project (#42) (#81)
- Apply uploaded CSS and Tailwind in the preview frame (#28) (#67)
- Host the preview in a sandboxed frame that's replaced when it navigates (#31) (#73)
- Answer /api/* with the documented errors, contract header and request limits (#7) (#58)
- Type-check exports and prove every fixture screen compiles (#19) (#82)
- Save the project to IndexedDB, with one editing tab (#41) (#77)
- Enforce coverage and bundle-size budgets in CI (#2) (#49)
- Build a default value for each prop from its type (#13) (#74)
- Show and rearrange the tree in a keyboard-operable layers panel (#36) (#78)
- Edit the selected node in the inspector (#35) (#75)
- Edit the project's settings (#38) (#72)
- List files and components in the library (#33) (#71)
- Create, rename, duplicate, delete and switch screens (#37) (#70)
- Read each component's props and their kinds (#12) (#69)
- Render the screen tree in the preview frame and report node boxes (#29) (#68)
- Lay out the editor and run analysis when files change (#24) (#66)
- Compile uploaded modules to CommonJS with resolved imports (#14) (#65)
- Evaluate compiled modules in the preview frame (#27) (#61)
- Find the exported components in uploaded files (#11) (#64)
- Scope CSS modules and mark CSS references with lightningcss (#15) (#63)
- Hold the project in an editor store with undo and redo (#23) (#62)
- Assemble a formatted screen file with its imports (#18) (#60)
- Add the preview frame entry and its postMessage protocol (#25) (#55)
- Resolve app paths, uploads and imports in shared (#5) (#57)
- Generate a screen's JSX from its layout tree (#17) (#56)
- Call the API from the editor with retries and an analysis queue (#21) (#54)
- Define the analysis and HTTP API contract in shared (#4) (#53)
- Edit a screen's layout tree with pure operations (#22) (#52)
- Serialize, parse and limit-check project files in shared (#6) (#51)
- Add the fixture components every check runs against (#10) (#50)
- Define the project model and its zod schemas in shared (#3) (#48)

### Fixed

- report preview package load failures to Sentry (#146) (#149)
- Keep back-to-back exports within 1.5 s on staging (#145) (#148)
- let browsers keep the content-hashed /assets/ files for a year (#144)
- Create a Sentry release and upload the web source maps for each develop build (#107) (#142)
- Give preview.html an empty data: icon so opening it in Firefox logs no CSP error (#113) (#114)
- Turn off Zod's eval probe so the editor loads with no CSP violation (#111) (#112)
- Keep the API's resident memory under 512 MB by bounding each analysis worker's whole heap and its replacement (#104) (#110)
- Report the editor's unexpected failures to Sentry and add an editor error boundary (#103) (#108)
- Add a gated /api/debug-sentry route that throws a test error (#102) (#106)
- save a change made as the editor appears (#100) (#101)
- Make node apps/api/src/index.ts start: shared's extensionless imports fail under Node (#59) (#80)

### Changed

- Preview coss ui components, and add the files they need (#139)
- Merge pull request #125 from bjdealey/claude/funny-clarke-ey964z
- Merge pull request #47 from bjdealey/factory/spec
