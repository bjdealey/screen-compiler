# Implementation plan: coss ui components in the preview

Source: [spec/SPEC-coss-preview.md](../spec/SPEC-coss-preview.md) and
[ADR-0010](../docs/adr/0010-packages-in-the-preview.md). The tickets are in
[plan-coss-preview.json](plan-coss-preview.json).

## Tasks

1. #128: Move the outside-package fixture to a package the preview won't have (low)
2. #129: Mark each unresolved import as a missing file or package (high); after #128
3. #130: Load coss's packages in the preview (high); after #129
4. #131: Add the pinned copy of coss ui's files (medium); after #129
5. #132: Offer to add missing coss files (medium); after #131, #130
6. #133: Offer coss's theme with its files (low); after #132
7. #134: Keep an earlier paste when pasting again (low)
8. #135: Show the file name when components share a name (low)
9. #136: Check coss components for parity (medium); after #131, #130
10. #137: Test pasting a coss particle from start to finish (low); after #133, #135, #134, #136

## Checkpoints

- After #130: a particle whose coss files were uploaded by hand renders in the preview, and both preview
  budgets pass.
- After #133: pasting a particle and using the notice is enough.
- After #137: every success criterion in the spec is met.

## Risks

| Risk                                              | Impact | Mitigation                                                                                   |
| ------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- |
| A package slips into the preview's starting code  | High   | #130 extends the bundle test and the budget script in the same PR                            |
| Loading packages first delays or reorders renders | High   | The latest render waits for the load, with unit tests for the order and for a failed package |
| Adding coss files changes the owner's own         | High   | The function that picks files never returns a path that exists, and a test checks it         |
| Icons add 143 kB to each new preview frame        | Medium | Verify measures it on staging; loading single icons is the recorded next step                |
| The coss copy and the packages drift apart        | Medium | Both come from the pinned commit, and a test loads every coss file against the packages      |
