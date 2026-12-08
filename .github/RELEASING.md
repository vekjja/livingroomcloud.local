# Releasing Living Room Cloud

**A release is a pull request.** Its title is the version and its description
is the release notes. Merging it publishes the release. A Pi with remote access
on hears about it from livingroom.cloud and offers it within a few minutes;
every other Pi offers it within twelve hours.

- [Branches](#branches)
- [Cut a release](#cut-a-release)
- [Write the release notes](#write-the-release-notes)
- [Choose the version](#choose-the-version)
- [System upgrades](#system-upgrades)
- [Releases that involve livingroom.cloud](#releases-that-involve-livingroomcloud)
- [Pre-releases](#pre-releases)
- [Hotfixes](#hotfixes)
- [When something goes wrong](#when-something-goes-wrong)
- [What a release contains](#what-a-release-contains)

## Branches

| Branch | What it is | How it changes |
| --- | --- | --- |
| `main` | The latest release. The default branch, and what the README on GitHub shows. | Only through pull requests. A merge from `dev` is a release. |
| `dev` | The next release. Day-to-day work lands here, and `pnpm deploy` from here puts it on a test device. | Direct commits for small changes, pull requests from short-lived branches for bigger ones. |
| `feature/...` | One piece of work, branched from `dev`. | Deleted after its pull request into `dev` is merged. |
| `hotfix/...` | An urgent fix to the released version, branched from `main`. | Released by its own pull request into `main`. See [Hotfixes](#hotfixes). |

```mermaid
flowchart LR
    work["feature branches<br/>and small commits"]
    dev["dev<br/>the next release"]
    main["main<br/>the latest release"]
    release["GitHub release<br/>tag · bundles · notes"]
    pi["Every installed Pi"]

    work -->|"pull request or push"| dev
    dev -->|"pull request titled<br/>Release v0.2.0"| main
    main -->|"on merge"| release
    release -. "offered as an update" .-> pi
    main -. "dev catches up" .-> dev
```

[`build.yml`](workflows/build.yml) tests the server and builds the bundles for
every pull request and for every push to `dev` and `main`.

## Cut a release

1. **Check that `dev` is ready.** Its latest build is green, and the build has
   been tried on a device with `pnpm deploy`.

2. **Open the release pull request** from `dev` into `main`. The title is the
   word "Release" and the version tag, nothing else:

   ```sh
   gh pr create --base main --head dev --title "Release v0.2.0"
   ```

3. **Write the release notes** as the description. See
   [Write the release notes](#write-the-release-notes).

4. **Wait for the checks.** "Test and build" builds the bundles, and its
   summary says whether the release brings a
   [system upgrade](#system-upgrades). "Plan" reads the title and fails when the
   version is malformed, already released, or not newer than the latest release.
   Its summary says what merging will publish.

5. **Merge with a merge commit**, not a squash:

   ```sh
   gh pr merge --merge
   ```

   A merge commit keeps the commits of `dev` on `main`, so `dev` can move
   straight forward to the release afterwards.

Merging runs [`release.yml`](workflows/release.yml), which does the rest:

- builds the merge commit with the version stamped into the server and the
  dashboard, and runs the server tests,
- records where the bundles were built (see
  [What a release contains](#what-a-release-contains)),
- tags the merge commit `v0.2.0` and publishes the GitHub release with the
  bundles and the notes,
- brings `dev` up to date with `main`, so builds of `dev` are named after the
  new release,
- tells livingroom.cloud, which passes the news to every device connected to
  its relay. The workflow proves who it is with a GitHub Actions OIDC token
  for the audience `livingroom.cloud`, so no secret is stored for this. If the
  site cannot be reached, the step only warns: devices still find the release
  on their next check.

Afterwards, update your checkout:

```sh
git checkout dev && git pull
```

Nobody creates the tag by hand, and nothing in the repository is edited to
change the version. **The git tag is the version.**

## Write the release notes

The description of the release pull request becomes the notes on the GitHub
release. The dashboard shows the same text in the update popup, so write it for
the person on the couch:

```markdown
## New

- Join a saved Wi-Fi network without typing its password again.
- Save a download to any folder.

## Fixed

- Restart in Settings now restarts the device.

---

Tested on a Pi 5 and a Pi Zero 2 W.
```

- Use headings and bullet lists. The dashboard shows them as plain text, so
  bold, links, and tables do not come through.
- Everything from the first `---` line down stays in the pull request and out
  of the release. Put testing notes and anything for reviewers there.
- With an empty description, GitHub writes the notes from the merged pull
  requests.

To change the notes after publishing, edit the release on GitHub. Editing the
pull request afterwards does nothing.

## Choose the version

Versions follow [semantic versioning](https://semver.org).

| Tag | Use it for |
| --- | --- |
| `v0.2.1` | A fix. |
| `v0.3.0` | A new feature. |
| `v1.0.0` | A change somebody has to do something for that a [system upgrade](#system-upgrades) cannot, such as writing the card again. |
| `v0.3.0-rc.1` | A pre-release. It is published, but never offered to a device. |

A build that is not a release is named after the last release and its distance
from it. Three commits after `v0.2.0`, [`scripts/version.sh`](../scripts/version.sh)
prints `0.2.0+3.gabc1234`. A device running that build is not offered `0.2.0`,
and is offered `0.2.1`.

## System upgrades

A release that changes the steps in
[`ansible/playbooks/upgrade.yml`](../ansible/playbooks/upgrade.yml), or a role
they use, brings a system upgrade. Each device installs the app, restarts into
it, and then runs those steps on itself.
[Updates](docs/updates.md#system-upgrades) has what happens on the device.

**Nothing has to be switched on, and there is no number to raise.**
[`scripts/system-version.sh`](../scripts/system-version.sh) compares the steps
with those of the releases before, and the build stamps the answer into the
server. When 0.17.0 changes the system and 0.18.0 only the app, both are built
for the system of 0.17.0, and a device that has it does nothing for 0.18.0. One
that comes straight from 0.16.0 gets the upgrade with 0.18.0.

What to keep in mind when a step changes:

- **The app is there first.** The new server runs on the old system for a few
  minutes, and for longer on a device that cannot reach GitHub. Write it to do
  without the new part until that arrives.
- **The steps run by themselves on a device somebody is using.** The top of
  `upgrade.yml` has what that asks of them. The build fails on a module that a
  device does not have.
- **`ansible/device/upgrade.sh` stays where it is.** The helper on every device
  starts an upgrade there.
- **The steps run as root on every device that installs the release.** Keep who
  can push tags to the repository as short a list as who may do that.

To try an upgrade before it is released, push a [pre-release](#pre-releases) tag
and run it on a test device that was provisioned:

```sh
sudo systemctl start livingroom-upgrade@0.17.0-rc.1
journalctl -fu livingroom-upgrade@0.17.0-rc.1
```

The release itself is then newer than its pre-release, so the test device gets
the upgrade like every other.

## Releases that involve livingroom.cloud

Remote access makes a device talk to the relay at livingroom.cloud, which is
released from [its own repository](https://github.com/vekjja/livingroom.cloud)
with its own version numbers. The two are not kept in step. What matters is
the protocol between them, which has a version of its own.

- **Most releases have nothing to do with it.** A change to the library, the
  player, or Wi-Fi needs nothing from livingroom.cloud.
- **Only add to what the device says to the relay.** A new header or a new
  field is fine: the relay ignores what it does not know. Do not rename or
  remove anything a released relay reads.
- **When both sides change, livingroom.cloud is released first.** The relay is
  made to accept the old way and the new, deployed, and only then is the
  device that uses the new way released. A device is updated when its owner
  gets round to it, so the relay always has older devices to serve.
- **Say so in the notes below the `---` line** when a release needs a
  particular livingroom.cloud release, and add a row to the table in
  [docs/versions.md](https://github.com/vekjja/livingroom.cloud/blob/main/docs/versions.md).

## Pre-releases

A pre-release is made by pushing a tag with a suffix. It needs no pull request
and can point at any commit, usually the tip of `dev`:

```sh
git tag v0.3.0-rc.1 origin/dev
git push origin v0.3.0-rc.1
```

The same workflow builds and publishes it, marked as a pre-release. Devices
only look at the latest full release, so nobody is offered it. Use one to try a
build on a device before the release, or to try a change to the release
workflow itself.

## Hotfixes

To fix the released version without shipping what is on `dev`:

```sh
git checkout -b hotfix/broken-thing origin/main
# fix, commit, push
gh pr create --base main --title "Release v0.2.1"
```

It is checked, merged, and published like any other release. The workflow then
merges it into `dev`, so the fix is not lost in the next release.

## When something goes wrong

**"Plan" fails on the pull request.** The message says why. Edit the title and
the check runs again.

**The release run fails after the merge.** Nothing is published until the last
step, so devices see nothing. For a failure that is not in the code, such as a
network error, open the run under Actions and choose **Re-run failed jobs**.
For a real failure, fix it through a normal pull request into `main`, then
publish that commit by tagging it:

```sh
git fetch origin
git tag v0.2.0 origin/main
git push origin v0.2.0
```

A tag without a suffix has to point at a commit on `main`. The notes are
written by GitHub in this case; edit them on the release.

**`dev` was not brought up to date.** The run says so in a warning. Do it by
hand:

```sh
git checkout dev && git merge origin/main && git push
```

**A release is bad.** Mark it as a pre-release so that it stops being offered,
then release a fix as the next version:

```sh
gh release edit v0.2.0 --prerelease
```

Devices that already installed it keep it until the fix is out. Never publish
different files under a version that devices have already seen.

## What a release contains

```
livingroom-0.2.0-linux-arm64.tar.gz    64-bit Raspberry Pi OS
livingroom-0.2.0-linux-arm.tar.gz      32-bit Raspberry Pi OS
SHA256SUMS
```

Each bundle holds the server as `livingroom` and the dashboard as `dashboard/`.
A device downloads the bundle for its processor, checks it against
`SHA256SUMS`, and test-runs the new server before replacing anything.
[Updates](docs/updates.md#how-a-device-updates) describes the whole process.

Each bundle also has a signed record on GitHub that says which workflow run
and which commit built it. To check a downloaded bundle against that record:

```sh
gh attestation verify livingroom-0.2.0-linux-arm64.tar.gz --repo vekjja/livingroomcloud.local
```

To build the same files locally into `dist/`:

```sh
sh scripts/build-release.sh
```
