# Release checklist

Nothing is published to a package registry: the package is private and both
bins run from a checkout. A release is a tagged commit with current docs.

1. **Issues.** Every issue in the release scope is closed with its proof, and
   the parent trackers are updated.
2. **Version.** Bump `version` in `package.json` (semver; a result-schema change
   also updates the constants in `src/core.mjs`).
3. **Tests.** Run `node test/run-tests.mjs` on Node 20, 22 and 24. The CI
   workflow `.github/workflows/test.yml` runs the same matrix on every pull
   request; it must be green.
4. **Fixture.** Run `node scripts/build-fixture-jar.mjs --check` so the
   committed jar matches its builder.
5. **Docs.** Update `README.md`, `docs/todo.md`, `docs/refs.md` and any contract
   doc whose fields changed. `node scripts/sync-issues.mjs --dry-run` must pass.
6. **Licence.** Check `LICENSE` and `THIRD_PARTY_NOTICES.md` for new
   third-party facts or notices. No mod code, game content or `.hmod` output is
   committed.
7. **Tag.** Commit the release notes, then create and push an annotated tag:

   ```sh
   git tag -a v0.1.0 -m "Horizon Port Kit v0.1.0"
   git push origin v0.1.0
   ```

8. **After.** Open a follow-up issue for anything that did not make the tag,
   and mark the roadmap notes that changed.
