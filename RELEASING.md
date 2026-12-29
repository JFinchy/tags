# Releasing

Each extension has its own version, in its `package.json`. Below 1.0, raise the middle number for new features and the last one for fixes. The first public version of Tagged is 0.1.0.

1. In a pull request, raise `version` in `apps/<app>/package.json` and say what changed in `apps/<app>/CHANGELOG.md`, under a heading with that version.
2. Merge it when the checks pass.
3. Tag that commit on `main` and push the tag:

   ```bash
   git tag tagged-v0.1.0 origin/main
   git push origin tagged-v0.1.0
   ```

   For No Twins the tag is `no-twins-v<version>`.

The **Release** workflow then checks that the tag, `package.json` and the built extension have the same version and that the commit is on `main`, runs that extension's checks, and makes a GitHub release with the zip, its SHA-256 and the notes from the changelog. Below 1.0 it is marked as a pre-release. A failed run publishes nothing.

No Twins still goes to the Chrome Web Store by hand: upload the same zip.
