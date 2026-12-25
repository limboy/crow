---
name: release
description: Cuts a new Crow desktop release — bumps the version, tags it, pushes, and lets GitHub Actions build the macOS (Apple Silicon) package with electron-builder and publish it live as a public GitHub Release. Use this whenever the user wants to "release", "ship", "cut a version", "publish a build", "make a new build available", or asks about the release/CI pipeline, auto-update, or electron-builder publishing for this repo — even if they just say "let's release" or name a version number.
---

# Crow release

Crow ships as a signed and notarized Electron app built by `electron-builder`. Releases are
cut by pushing a `vX.Y.Z` git tag; `.github/workflows/release.yml` then does the actual
build on a macOS Apple-Silicon GitHub runner and publishes the artifacts. Local
machines never need to run `electron-builder` themselves for a real release — that
step is CI's job, so the artifact is built from exactly what's in the tagged commit.

Only macOS arm64 is wired up right now (see `electron-builder.yml` — `mac.target`
pins both `dmg` and `zip` to `arch: [arm64]`). Windows/Linux scripts still exist for
local `dist:win` / `dist:linux` builds but aren't part of this CI pipeline.

## The release goes live automatically — there is no draft step

The workflow creates the GitHub release as a draft, builds, signs, notarizes and
uploads into it, checks that the dmg, zip and `latest-mac.yml` are all there, and
then makes it **public** itself — no human clicks "Publish release." The draft only
exists so that a build that fails halfway never shows up as a release. That means **the tag push is the
actual publish step**: once `git push --follow-tags` lands and CI goes green, the
build is live and users can download it. There is no later review point to catch
a bad release before it's public.

(Releases once stayed drafts until someone clicked publish. That was intentionally
removed at the user's request in favor of full automation — don't bring it back.)

## Before touching anything: confirm with the user

Pushing a tag is the point of no easy return: it kicks off CI, and a green run makes
the build public immediately, with no draft to review first. Before running
`npm version` or pushing, confirm with the user:
- which version bump (patch / minor / major, or an explicit version)
- that the working tree is clean and on `main`

Don't push a tag on the user's behalf without that confirmation, even if they've
approved a release before — get it per release.

## Steps

1. **Sanity-check the tree.**
   ```bash
   git status --porcelain   # must be empty
   git branch --show-current  # should be main (or confirm with the user if not)
   git pull --ff-only
   ```

2. **Fail fast locally before tagging anything.** CI runs these too, but
   catching a break here avoids burning a CI run and a tag on a broken commit:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

3. **Write the release notes.** They're the **Unreleased** section of `CHANGELOG.md`,
   and users read them in the app's update window — so say what changed for someone
   using Crow, not what changed in the code. Compare the section with what's actually
   going out, add what's missing, show it to the user, and commit it:
   ```bash
   git log --oneline "$(git describe --tags --abbrev=0)"..HEAD
   ```

4. **Bump the version.** `npm version` updates `package.json`, turns **Unreleased** into
   the section of the new version (`scripts/changelog.mjs`), commits, and creates
   the `vX.Y.Z` tag in one step — don't hand-edit the version field. It refuses if
   **Unreleased** is empty:
   ```bash
   npm version patch   # or: minor | major | 1.2.3
   ```

5. **Push the commit and the tag together** (this is the confirmed, outward-facing
   step from above):
   ```bash
   git push --follow-tags
   ```

6. **The workflow starts automatically** on the tag push. Watch it rather than
   guessing at timing:
   ```bash
   gh run watch $(gh run list --workflow=release.yml -L 1 --json databaseId -q '.[0].databaseId') --exit-status
   ```
   It runs the tests, builds on `macos-26`, pre-creates a draft GitHub release whose
   text is the version's section of `CHANGELOG.md`, runs
   `electron-builder --mac --arm64 --publish always`, and uploads the `dmg`, the
   `zip`, and `latest-mac.yml` to that release. The last step publishes it — live the
   moment the run goes green, no manual step after.

7. **Confirm it's live and hand the link to the user**:
   ```bash
   gh release view vX.Y.Z --web
   ```
   There's nothing left for them to click — just let them know the build is out.

## If the build fails or you need to redo it

A failed run leaves nothing public: the release stays a draft until the last step.
Fix the problem, delete the leftover draft and tag, and start over from step 4 —
don't reuse the version number. Check that it really is still a draft first:
```bash
gh release view vX.Y.Z --json isDraft,assets  # see what's actually out there
gh release delete vX.Y.Z --yes 2>/dev/null   # only after confirming with the user
git push origin :refs/tags/vX.Y.Z
git tag -d vX.Y.Z
```
If a release already went public with broken assets, tell the user before
deleting it — don't silently remove something that may already have been downloaded.

### Known failure mode: duplicate releases from a publish race

`electron-builder`'s `dmg` and `zip` mac targets each call get-or-create on the
GitHub release for the tag when publishing, and those calls can race — both see "no
release yet" and each create one, splitting the assets (e.g. `dmg` in one release,
`zip` + `latest-mac.yml` in another). `.github/workflows/release.yml` has a step
that pre-creates the release before `electron-builder` runs specifically to close
this race, but if it ever shows up anyway (e.g. workflow was dispatched manually and
skipped that step, or the race happens elsewhere), check `gh release list` for two
entries under the same tag, merge the assets into one via the GitHub API, and delete
the other.

### Known failure mode: releases pile up as drafts

`electron-builder` uploads to whatever release it finds for the tag, draft or not, and
never flips a draft to published. The workflow's last step ("Publish release") does
that. If a green run leaves a draft behind, or that step says an asset is missing,
start there: `gh run view --log` shows what `electron-builder` uploaded or skipped.

## Auto-update

Installed copies update themselves with `electron-updater` (`src/main/updater.ts`),
which polls the public releases for `latest-mac.yml` and downloads the `zip` — so
every release has to carry both, and a broken release reaches existing users, not
just new downloads. The release's text is shown in the update window, so correcting it
on GitHub corrects it there too. Squirrel.Mac refuses updates to an unsigned app, which is one
more reason signing has to keep working.

## Signing and notarization

The workflow signs and notarizes the build, which is what makes Squirrel.Mac-based
auto-update possible and avoids the Gatekeeper "unidentified developer" / "app
is damaged" warnings today. `electron-builder` handles both automatically — signing
via `CSC_LINK`/`CSC_KEY_PASSWORD`, notarizing via `APPLE_ID`/
`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` (see `MacTargetHelper.getNotarizeOptions`
in `app-builder-lib` — it notarizes automatically whenever those three env vars are
present, no extra `electron-builder.yml` config needed). All five values are GitHub
repo secrets, wired into `.github/workflows/release.yml`:

| Secret | What it is | Where to get it |
| --- | --- | --- |
| `CSC_LINK` | Base64 of the "Developer ID Application" `.p12` cert | Keychain Access → export the cert → `base64 -i cert.p12` |
| `CSC_KEY_PASSWORD` | The password set when exporting that `.p12` | chosen during export |
| `APPLE_ID` | Apple Developer account email | — |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password | appleid.apple.com → Sign-In and Security → App-Specific Passwords |
| `APPLE_TEAM_ID` | 10-character Team ID | developer.apple.com/account → Membership Details |

If a build ever fails notarization or signing, `gh run view --log-failed` on the
failed run shows the `@electron/notarize` / codesign error directly — Apple's
rejection reasons (e.g. missing entitlements) show up there.
