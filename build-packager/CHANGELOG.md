# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Any Host header is accepted by default (`BP_ALLOWED_HOSTS`, default `*`; a comma list such as `127.0.0.1,localhost` restricts it again). `run.sh` and the Docker image take `BP_HOST` / `BP_PORT` (default `127.0.0.1:8090`).

### Added
- Initial project setup
