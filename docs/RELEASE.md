## Production store submission (tag `v.*`)

An rc (`-rc.N`) or stable (`vX.Y.Z`) tag triggers the Bitrise `release-builds` pipeline → `ios-production` + `android-production` + `web-production`.

Staging and production are built by separate pipelines so a nightly does not burn four build machines:

| Tag              | Pipeline         | Builds                                                     | Smoke gate |
| ---------------- | ---------------- | ---------------------------------------------------------- | ---------- |
| `vX.Y.Z-alpha.N` | `nightly-builds` | `ios-staging` + `android-staging` + `web-staging`          | yes        |
| `vX.Y.Z-rc.N`    | `release-builds` | `ios-production` + `android-production` + `web-production` | no         |
| `vX.Y.Z`         | `release-builds` | `ios-production` + `android-production` + `web-production` | no         |

The smoke gate only runs on staging builds: they are the only ones that bake `DISABLE_SCREEN_CAPTURE_PREVENTION`, and Appium cannot drive a `FLAG_SECURE` surface, so a production build hangs rather than failing usefully. An rc is therefore covered by the nightlies it descends from, not directly. Production is likewise not built nightly, so a production-only break (scheme, signing, flavor) surfaces at rc time rather than the next morning.

An rc shows the plain `X.Y.Z` in the settings footer, the same string its stable promotion shows, because it ships under the version it is a candidate for: the iOS and Android builds bake its tag into the app config without the `-rc.N` suffix. The build number beside it is what identifies the exact build. Nightlies keep their `-alpha.N`. Note that iOS and Android build numbers for one rc are not comparable: Android adds `BUILD_NUMBER_OFFSET` to the Bitrise counter and iOS does not.

### Cutting a golden release

Run the `Release / Stable` workflow from the Actions tab. It tags the most recent rc's commit with the equivalent stable version (`v7.0.2-rc.3` → `v7.0.2`), publishes the GitHub Release, and fires the production builds. Leave the input blank to promote the highest rc, or name an older one explicitly.

It tags the rc's _commit_, not `main`: that commit is what was built and put in front of QA. No version bump is needed afterwards: `create-prerelease-tag.sh` sees the new stable tag and rolls subsequent prereleases to the next patch.

### Capturing release fixtures

After a stable tag is cut, capture what that release writes to disk so the upgrade harness can replay it:

```sh
git fetch origin tag vX.Y.Z
pnpm capture:release-fixtures --tag vX.Y.Z
pnpm lock:migrations --fixture release-fixtures/vX.Y.Z/manifest.json
pnpm capture:release-fixtures --tag vX.Y.Z --verify
```

Then capture the same tag over the previous stable tag's set, for the devices that installed both:

```sh
pnpm capture:release-fixtures --tag vX.Y.Z --from vA.B.C
pnpm lock:migrations --fixture release-fixtures/stepped/vA.B.C-to-vX.Y.Z/manifest.json
pnpm capture:release-fixtures --tag vX.Y.Z --from vA.B.C --verify
```

The capture boots the tag's own code headless in a temporary worktree and writes `release-fixtures/<tag>/` (the persisted MMKV, Keychain and SQLite state for every platform and account-kind scenario). The tag must exist locally. The lock command pins the set's manifest, which in turn pins every file by hash. `--verify` captures again and lists every file that differs from the committed set; run it before committing. Commit both directories together with their new `migrations.lock` lines.

A committed set is never overwritten. A later edit to its manifest fails `pera/shipped-migrations-unchanged`, and an edit to any other captured file fails `tools/release-fixtures/__tests__/releaseFixtureSets.spec.ts`. A tag no driver lists is refused. Add it to that driver's `tags` in `tools/release-fixtures/drivers/index.ts` when the driver still boots it, or write a new driver; `tools/release-fixtures/README.md` covers both.

The capture installs and builds the tag, so it needs network access and write access to the repository's `.git/worktrees`. It does not run in CI.

### Moving to a new minor or major version

Push the first prerelease of the new version by hand (`git tag -a v7.2.0-rc.1 -m v7.2.0-rc.1 && git push origin v7.2.0-rc.1`). `create-prerelease-tag.sh` follows the highest prerelease base it finds, so the nightlies and the biweekly rc continue as `v7.2.0-alpha.N` and `v7.2.0-rc.N` with no `package.json` bump. The marketing version comes from the tag, not `package.json`. A mistyped higher tag captures every channel until it is deleted from origin.

### iOS

- Builds the `Pera7Production` scheme and uploads to TestFlight (`fastlane ios deploy_testflight`).
- Promotion to the App Store (with phased release) is manual from App Store Connect.

### iOS Firebase App Distribution

The pera-admin iOS job can also deliver an ad-hoc export of the same archive
that it uploads to TestFlight. This is opt-in: the default staging and production
jobs continue delivering through TestFlight. A build with uploads disabled never
exports or uploads a Firebase IPA.

Before enabling staging, select its iOS app in Firebase App Distribution and
complete **Get started**. Prepare ad-hoc profiles for both
`com.algorandllc.perarn.staging` and
`com.algorandllc.perarn.staging.PasskeyAutofillCredentialProvider`, including the
QA devices' UDIDs and the same Apple Distribution certificate used by CI. App
Store profiles cannot make an IPA installable through Firebase. Leave the
existing TestFlight profiles unchanged.

Add these secret names for staging (the daemon resolves `STAGING_`-prefixed
values before bare names):

- `FIREBASE_SERVICE_ACCOUNT_BASE64`: existing Firebase upload credential with App Distribution access.
- `IOS_FIREBASE_PROVISIONING_PROFILE_BASE64`: ad-hoc app profile, base64.
- `IOS_FIREBASE_AUTOFILL_PROVISIONING_PROFILE_BASE64`: ad-hoc AutoFill extension profile, base64.
- `IOS_FIREBASE_PROVISIONING_PROFILE_NAME`: app profile's name.
- `IOS_FIREBASE_AUTOFILL_PROVISIONING_PROFILE_NAME`: extension profile's name.

Then change these two fields of `nightly.jobs.ios-staging` in
`ci/pipelines.yml` (keep the other environment fields and job settings):

```yaml
env:
    FIREBASE_IOS_DISTRIBUTION: 'true'
    FIREBASE_TESTER_GROUPS: '<aliases of tester groups in the iOS app>'
secrets: *ios_firebase_secrets
```

`_ios_firebase_secrets` in that manifest is the opt-in secret list. It includes all
normal iOS build secrets plus the five names above; missing values fail with an
actionable message before building. Unset or `false` keeps Firebase disabled.
`FIREBASE_TESTER_GROUPS` is required: tester groups belong to each Firebase app,
so name groups you have confirmed exist in the iOS one. The lane obtains the Firebase app ID from the environment-selected
`config/GoogleService-Info.plist`; `FIREBASE_APP_ID_IOS` can explicitly override it. Set
these non-secret options in the job's `env` when needed.

The job passes pera-admin's release notes summary to Firebase when the build
has one, else the changelog, and stores a separate
`*-firebase.ipa` artifact. The App Store IPA and TestFlight delivery stay intact.
Firebase uploads occur after TestFlight; a Firebase export/upload failure fails
the job even if TestFlight has already accepted its build. A production opt-in
uses the same flag and secret list but needs production-specific ad-hoc profiles
for the main app and `.autofill-extension` target, and `changelog` in its `needs`.

See [Firebase's iOS fastlane guide](https://firebase.google.com/docs/app-distribution/ios/distribute-fastlane)
and [ad-hoc tester device registration](https://firebase.google.com/docs/app-distribution/register-additional-devices).

### Android

- Builds an AAB and uploads it to the Play `internal` track (`fastlane android deploy_internal`), then builds an APK and distributes it to Firebase App Distribution (`pera,pera-alpha`). Both run sequentially within the one lane, and the Firebase step is intentionally fatal: a Firebase failure fails the workflow even after the Play upload has already succeeded.
- The Play release's en-US "What's new" is pera-admin's release notes summary (`CI_RELEASE_NOTES_SUMMARY`) when the build has one; without it the release carries no notes. The full changelog would exceed Play's 500 characters.
- Promotion to production (with staged rollout %) is manual from Play Console.
- On CI, the Android lanes upload native symbols to Crashlytics as their last step, so a failed or stalled upload can't hold back the delivery. Direct `./gradlew` builds upload none.

### Browser extension

- Builds a zip of `apps/browser/dist`, `pera-extension-web-<environment>-<tag>-<sha7>.zip`, with a `.sha256` beside it.
- On an rc tag (`vX.Y.Z-rc.N`), Bitrise `web-production` uploads the package to the Chrome Web Store item as its pending draft (`tools/release/upload-chrome-web-store.mjs`). The stable tag re-tags the rc's commit, whose package the store already holds as its draft or in review, so it uploads nothing. It never publishes: [submitting a stable version](#submitting-the-extension-for-review) is a separate pipeline. pera-ci's `web-production` signs and uploads it the same way once `CI_UPLOADS_ENABLED` is on for its release pipeline; turn the Bitrise steps off then, in the YAML stored on bitrise.io, or the two CIs replace each other's draft.
- With `CWS_CRX_SIGNING_KEY_BASE64` set, `tools/release/sign-extension-crx.mjs` first wraps the zip, byte for byte, in a CRX3 signed with that key, and the `.crx` is what is uploaded and deployed as an artifact with its own `.sha256`. The store's "Verified CRX uploads" setting (Package tab of the Developer Dashboard) rejects a plain zip, so after the opt-in a manual upload must use the `.crx` artifact, and the secret and the opt-in have to go live together. Without the secret the zip is uploaded, which the store accepts only while the setting is off.
- The signing key is an RSA 2048 pair made by hand, `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out cws-crx-signing-key.pem`; the secret is the PEM base64-encoded (`base64 < cws-crx-signing-key.pem | tr -d '\n'`), and the public half, `openssl pkey -in cws-crx-signing-key.pem -pubout`, is what the opt-in asks for. Keep the private key offline with two holders and outside any Google account: a lost key means a support ticket and up to a week without updates, and a dashboard account that is taken over cannot upload a package without it.
- Bitrise runs the YAML stored on bitrise.io for every branch and tag, not this repository's `.bitrise/bitrise.yml`, so a change to the store upload steps here takes effect only once it is copied there. The signing and upload steps skip a ref without their script, such as a support branch cut before them: upload that ref's package by hand after checking it against its `.sha256` (once the opt-in is on, only a CRX is accepted, and only a ref with the signer produces one).
- The upload authenticates as a Google service account whose email is added under Account in the Developer Dashboard. A dashboard change to the item's visibility blocks publishing through the API until one manual publish, but not uploading.
- If the store refuses the upload, as it can while the previous rc is still in review, `web-production` fails on purpose so the release shows it. The zip, and the CRX when there is one, are deployed regardless, so upload them by hand once the store takes uploads again; the step's log shows whatever the store returned with the refusal.
- Upload only a `production` package. A staging zip talks to the staging backend and carries "(staging build)" in its description.
- A production zip carries no API key and needs `WEB_INTEGRITY_MINT_ENABLED`, `WEB_INTEGRITY_BEARER_ENABLED` and `WEB_INTEGRITY_ENROL_ENABLED` all on (`apps/browser/scripts/manifest.mjs` fails the build otherwise), so the production backend must accept enrolled web tokens before its package is uploaded.
- Shipping the extension alone: tag on the `support/vX.Y.Z` branch, then start Bitrise `web-production` by hand on that tag rather than the whole `release-builds` pipeline, so no mobile artifact is built for it. The same CI change also lands on `main`, because pera-ci reads `ci/pipelines.yml` only from there.
- The manifest `version` is the tag's `X.Y.Z` with the build number as a fourth part, and `version_name` is `X.Y.Z`. The store rejects a package whose `version` is not higher than the last one it accepted; the build number is what keeps two rcs of one version in order.

### Submitting the extension for review

Once mobile ships `vX.Y.Z`, start the Bitrise pipeline `submit-extension` by hand: **Start build**, then **Advanced**, with the tag `vX.Y.Z` as the source and `submit-extension` as the target. Nothing triggers it, because a stable tag is cut before mobile is out and its `release-builds` run may be aborted.

1. `check-store-submission` asks the store about that version. When it is already live, in review or approved and waiting for Publish, the pipeline ends green without building anything.
2. `web-production` builds the tag as it builds an rc, signs the package, uploads it and submits it (`tools/release/submit-chrome-web-store.mjs`). The version goes live by itself once Google approves it.

On pera-ci the same submission is `pera-dashboard run submit-extension vX.Y.Z` on the build host (`ci/jobs/submit-extension.sh`). It runs only once `submit-extension` is in the host's `PERA_DASHBOARD_UPLOADS` and `release_ci_uploads` is on, and only for a tag that has the script. Start it on one CI, not both.

- It submits a package it has just built, never the draft it finds. The store's API reports the live revision and the submitted one but not the draft's version, and every rc replaces the draft, so the draft can be a version mobile has not shipped. After submitting, it compares the version the store took into review with the one it uploaded, and cancels the submission if they differ.
- The package is a new build of the rc's commit, not the file QA installed, and carries a higher build number. It replaces the draft, including a later rc's.
- Google asks for a version number larger than "the previous version" without saying whether an unsubmitted draft counts. If the store refuses `X.Y.Z` because a later rc's draft is higher, the job fails before submitting anything, and the extension ships with the next stable version.
- It stops with an error when the tag is not a stable one, another version is in review, a newer version is live, or the store has rejected that version or taken the item down. A rejection is fixed and resubmitted in the Developer Dashboard.
- Both workflows run the script from `main`, not from the tag, so a stable tag older than the script can be submitted too.
- If the job fails after "publish", look at the item in the Developer Dashboard before starting it again: the submission may have gone through.

### Bitrise config

Bitrise runs the YAML stored on bitrise.io; `.bitrise/bitrise.yml` mirrors it. The dashboard editor saves Ruby's `YAML.dump` of the config with every key sorted and drops YAML comments, so keep the mirror in that text: `pnpm format:bitrise` writes it, and `pnpm check:bitrise-yml` (pre-push and CI) fails on anything else. A paste into the editor then diffs only real changes. Put rationale inside a step's script, where it survives a save.

Every workflow that clones the repository first runs "Refuse a commit outside main and support branches", which fails a build whose commit neither main nor a `support/*` branch on origin contains, before any script from the checkout sees the build's secrets. Its script is inline on purpose: the copy on bitrise.io is the one a pushed commit can't change, so it only takes effect once pasted there. A support release's tag has to sit on a `support/*` branch pushed to origin.

Copy the mirror for a paste in a UTF-8 locale, `LANG=en_US.UTF-8 pbcopy < .bitrise/bitrise.yml`: without one, `pbcopy` garbles the emoji and other non-ASCII characters.

`android-staging` builds native code for `arm64-v8a` only (`ORG_GRADLE_PROJECT_reactNativeArchitectures`), a quarter of the native compile. Its APK reaches only Firebase testers and the BrowserStack smoke gate, and every device Crashlytics saw on the last 20 staging builds was a 64-bit ARM phone. It does not install on an x86 emulator or a 32-bit-only phone. Production keeps all four ABIs.

### Nightly E2E builds

The `nightly-builds` pipeline also builds `android-e2e` and `ios-e2e`: the staging app with `E2E_FIXTURES=1`, which adds a deeplink that rewrites wallet state, so they are never uploaded to Firebase, TestFlight or a public install page (`E2E_BUILD=true` turns each of those off in the shared build workflows). Each build checks its own bundle for the fixture deeplink, uploads to BrowserStack and shares its `bs://` id. `dispatch-e2e` then starts "E2E / BrowserStack" on `main` with both ids, and the nightly card has a row for each step. With one build failed the other platform still runs.

### Required Bitrise secrets

<!-- doc-hygiene-ignore-next-line stale-path reason: written by CI at build time, never committed -->

- `ANDROID_JSON_KEY_FILE`: Play service-account JSON (global secret; written to `apps/mobile/config/api-key.json`).
- `FIREBASE_SERVICE_ACCOUNT_BASE64`: Firebase service account (base64).
- The Chrome Web Store secrets below (`CWS_*`) are protected and not exposed to pull-request builds: between them they can sign a package, upload it and submit it to go live.
- `E2E_DISPATCH_GITHUB_TOKEN`: fine-grained GitHub token with Actions write on this repository. `dispatch-e2e` uses it to start "E2E / BrowserStack" with the uploaded E2E app ids; `validate-env.sh` fails that workflow without it. The device run also needs `BROWSERSTACK_USERNAME` and `BROWSERSTACK_ACCESS_KEY` as GitHub repository secrets.
- `CWS_SERVICE_ACCOUNT_BASE64`, `CWS_PUBLISHER_ID`, `CWS_ITEM_ID`: Chrome Web Store service-account JSON key (base64, from the PeraCI Google Cloud project), publisher and extension item. Without them `web-production` fails at the upload step on an rc tag, after the zip is built.
- `CWS_CRX_SIGNING_KEY_BASE64`: RSA 2048 private key PEM, base64, that signs the extension CRX. Optional until the store's verified-CRX opt-in; required after it, or every upload is rejected. pera-ci requires the name, so store it empty there until the key exists.
- `PRODUCTION_FIREBASE_APP_ID_ANDROID`: Firebase Android app ID, aliased to `FIREBASE_APP_ID_ANDROID` by `setup-env-secrets.sh`. Required. If unset, the Firebase step aborts the release with `app: nil` _after_ the AAB is already on Play.
- `PRODUCTION_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER`, `STAGING_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER`: Google Cloud project number Play Integrity attests against, aliased to `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` by `setup-env-secrets.sh`. Required for android: empty, every attestation fails.
- `PRODUCTION_ANDROID_GOOGLE_SERVICES_BASE64`, `PRODUCTION_IOS_GOOGLE_SERVICE_INFO_BASE64`, and the iOS signing/profile secrets, as already used by the production workflows.

### Ops prerequisite

The package in `ANDROID_PACKAGE_NAME` (today `com.algorand.perarn`; `com.algorand.android` after WB‑1/WB‑2) MUST already exist in Play Console with an `internal` track, and the service account in `ANDROID_JSON_KEY_FILE` MUST have release access. A Play-accepted AAB is impossible until this is in place.
