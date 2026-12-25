# BUG-20261225-009 — Media storage fixture counted nonexistent objects as downloads

The S3 credential case in `v2-media-options.e2e.test.ts` reported three reads for two uploads during `GITHUB_ACTIONS=false bun turbo test --concurrency=2`. Each uploaded object should be downloaded once. The original log did not identify the third request. Thirty focused repetitions each showed two distinct signed reads.

The fixture counted every non-PUT request and returned 200 even when the object did not exist. Inserting a temporary `GET /unrelated` against the fixture before generation reproduced the three-read failure. The same probe now returns 404 and the test passes. This demonstrates the counting defect but leaves the original request source unknown.

The fixture now records only GETs of uploaded objects and compares the downloaded paths with the two uploaded paths in order. Duplicate downloads and wrong credentials still fail. With the probe removed, `bun test --timeout 30000 test/e2e/v2-media-options.e2e.test.ts` in `packages/apexo` passed 13 tests and 99 assertions.
