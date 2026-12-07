# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- Swarm Deployer: the "target has no registry, image is not pushed" warning now also shows when the service runs a plain tag like `:dev` (it used to show only for digest-pinned images, so the skipped push was silent).

### Added
- Swarm Deployer wizard: packages are grouped in one card per service, showing the newest 3 with "Show N older", plus a "Filter services" box. The Next / Deploy footer stays on screen at all widths, and steps slide in when you move between them.
- Wizard step **Changes** (Package → Password → Changes → Review): a GitHub-style diff of the package against the last deployed package (or the previous one in the folder). It shows a changed-file list with +/− counts, collapsible files, and **Unified** / **Split** tabs. `image.tar` shows its size before → after. A first deploy lists the package's files instead. New API `POST /api/deploys/changes`; the zips are read in place on the target, and the image tar is never downloaded.
- Review step: a "What will change" block shows the running image (−) and the new image (+), followed by the numbered actions the deploy takes.
- Run view: GitHub-Actions-style steps with a progress bar and an "N of 10 done" count. Each step expands to show its own log lines. The running step and a failed step open automatically; click any step to open or close it. Before/After is shown as a red/green diff.
- Animated "GIF" moments (pure CSS + emoji, no downloads), picked at random:
  - when a deploy you are watching succeeds (rocket, whale with containers, trophy, disco) or fails (rain, lifebuoy);
  - when the zip password is accepted (unlocked, folds away after ~3 s) or wrong (shaking lock).
  To use your own GIFs, list them in `frontend/gifs/gifs.json`. `scripts/fetch_gifs.sh` downloads 18 top Tenor hits (celebration / fail / access granted / access denied) into that folder and lists them. `.mp4` / `.webm` files (how Telegram saves GIFs) play muted on a loop. Run `scripts/index_gifs.py` after dropping files named `success-*`, `failed-*`, `password_ok-*` or `password_bad-*` into the folder. Reopening a finished deploy stays quiet, and reduced-motion settings are respected.
- `run.sh` is back on port 8095 (8090 is Build Packager's).
- `scripts/mock_server.py`: serves the real UI with fake data (no servers needed) for clicking through deploys. Password `wrong` gives an error and the `*broken*` package fails and rolls back.

### Changed
- Swarm Deployer: any Host header is accepted by default (`SD_ALLOWED_HOSTS`, default `*`; set a comma list such as `127.0.0.1,localhost` to restrict it). `run.sh` and the Docker image take `SD_HOST` / `SD_PORT` (default `127.0.0.1:8095`).
- Swarm Deployer: one connection per target. Each target has two full paths: the packages folder (where new image zips arrive) and the backup folder. The separate SFTP file server and the "folder on this computer" source are gone; set the packages folder on the target again after updating.
- A package deploys to the target it is on; with several targets the wizard asks which one.
- Work dir removed: a deploy's temporary tar goes to `<backup_dir>/.work/`.

### Added
- Initial project setup
