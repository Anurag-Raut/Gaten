# Internal testing releases

| Action | Result |
| --- | --- |
| Push to `dev` | No push workflow or Play upload |
| Open or update a pull request; push to `main` | Existing CI checks and debug APK |
| Save a draft release | No deployment |
| Publish a GitHub pre-release tagged from `dev` | Signed APKs and AAB; AAB uploaded to Play internal testing |
| Publish a regular release | Release job skipped; no deployment |

Tag each release `vX.Y.Z` and title it `Gaten X.Y.Z`, where `X.Y.Z` is the release number (`versionName`). The **pre-release checkbox** controls deployment, not the name or tag prefix. The workflow builds the tagged commit, checks that it is in `dev`'s history, and uploads only to the existing `com.gaten` internal testing track.

## One-time setup

1. Merge the workflow changes into `dev` before you create a release tag. The tagged commit must contain `.github/workflows/release.yml`. This release event uses the tagged commit's workflow, so a separate merge into `main` is not required.
2. Keep these repository Actions secrets configured:
   - `ANDROID_KEYSTORE_BASE64`: base64-encoded upload keystore.
   - `ANDROID_KEYSTORE_PASSWORD`: keystore password.
   - `ANDROID_KEY_ALIAS`: upload key alias.
   - `ANDROID_KEY_PASSWORD`: upload key password.
   - `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`: complete service account JSON key.
3. In Play Console, the app must exist as `com.gaten`. Enable the Google Play Android Developer API in the service account's Cloud project. Grant that account permission to release this app to testing tracks.
4. Add tester accounts in Play Console's internal testing settings and share the opt-in link. Testers must opt in to receive updates.

The existing secrets can be reused. To encode a keystore on Linux, run `base64 -w 0 upload-key.jks`. Keep its output and the service account key private.

## Increment the release number

Do this before every internal testing build. Two builds must never have the same release number.

1. Increment `versionName` in `app/build.gradle.kts`. Increment the last number, unless the user gives a different one.
2. Set the same number in `package.json` and in both places in `package-lock.json`. `npm version X.Y.Z --no-git-tag-version` changes both files.
3. Add an entry for the number to `RELEASE_NOTES` in `src/rn/ui/whats-new.ts`. A test fails if the entry is missing.
4. Commit the change as `chore(release): X.Y.Z` and merge it into `dev`.
5. Open a pull request from `dev` to `main` with the title `Release X.Y.Z`. List the changes in the body, then merge it.

## Publish through GitHub

1. Merge the changes that you want to test into `dev`, then increment the release number.
2. Open the repository's **Releases → Draft a new release** page.
3. Create the tag `vX.Y.Z` and select **Target: dev**.
4. Enter the title `Gaten X.Y.Z`. List the changes first in the notes, then what testers should check.
5. Check **This is a pre-release**, then click **Publish release**. Saving a draft only prepares it. Publishing starts the build and internal Play upload.
6. Open **Actions → Release** and inspect the run for that tag. After success, download the APKs and AAB from the run's **Artifacts** section. Confirm the new version in Play Console's internal testing track. These files are Actions artifacts, not attachments on the GitHub Release page.

The GitHub tag does not change the Android version shown to users. That version is `versionName` in `app/build.gradle.kts`, so the tag must match it. The AAB's `versionCode` is `1000 +` this release workflow's run number, starting above the old CI counter (87 when this flow was introduced). The existing Gradle configuration gives standalone APKs ABI-specific version codes. Keep any future workflow counter or offset changes above the highest version already uploaded to Play. GitHub's run ID is too large to use as an Android version code.

## Agent CLI procedure

Use this procedure when the user asks to publish an internal testing release. Use their requested commit if supplied. Otherwise, use the latest remote `dev` commit. Publishing distributes the build to internal testers. If the user asks only for a draft, add `--draft` to the release command and report the draft URL.

1. Increment the release number as described above. Then fetch `dev`, resolve a fixed commit, check that it includes the workflow, and read its release number:

   ```sh
   git fetch origin dev
   release_commit=$(git rev-parse origin/dev)
   git cat-file -e "${release_commit}:.github/workflows/release.yml"
   version=$(git show "${release_commit}:app/build.gradle.kts" | sed -n 's/.*versionName = "\(.*\)"/\1/p')
   ```

   For an explicitly requested commit, resolve that commit instead and verify that `git merge-base --is-ancestor "$release_commit" origin/dev` succeeds. If it is outside `dev` or does not include the workflow, stop and report the reason. A release does not include local uncommitted changes.

2. Check that this release number is new. Compare it with `versionName` at the tag of the previous internal testing release, and check that `git ls-remote --tags origin "v$version"` prints nothing. If the number is not new, stop and increment it. Write the release notes to a temporary file. Start with a `## Changes` list, then add `## What to test`.

3. Publish with a fixed SHA so a concurrent `dev` push cannot change the build. Replace the notes path below:

   ```sh
   gh release create "v$version" \
     --repo Anurag-Raut/Gaten \
     --target "$release_commit" \
     --prerelease \
     --title "Gaten $version" \
     --notes-file /path/to/release-notes.md
   ```

   `--target` is required. If it is omitted, the tag goes on the default branch. `--prerelease` is required for this workflow to build and upload.

4. Find the matching release run and follow it to completion:

   ```sh
   gh run list --repo Anurag-Raut/Gaten --workflow release.yml \
     --event release --commit "$release_commit" --limit 5
   gh run watch RUN_ID --repo Anurag-Raut/Gaten --exit-status
   ```

   If several runs share the same commit, select the run for the new tag. Allow time for the event to arrive. If the workflow does not appear in the Actions menu yet, look in the repository's overall Actions run list.

5. Report the release number, release URL, tag, commit SHA, workflow run URL, and whether **Upload to Google Play internal testing** succeeded. Include artifact names. A published GitHub Release alone does not prove a successful Play upload.

## Failed or skipped releases

- A regular release skips the release job. If you check the pre-release box later, that is an edit, not a new `published` event. Increment the release number and publish a new pre-release.
- A tag outside `dev` fails before building. Increment the release number and create a new tag from the intended `dev` commit. Do not move an existing release tag.
- If a run failed before the Play upload, fix the reported problem and rerun it. Reruns keep the same version code. If Play already has that version code, increment the release number and publish a new pre-release, so the next run gets a new code.
- If Play requires the first upload to be manual, download the saved AAB from the run and upload it through Play Console. Use the same upload keystore later.

GitHub documents the [`release` event](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#release) and [pre-release creation](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).
