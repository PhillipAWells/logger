# logger

Structured logging with pluggable transports.

[![CI](https://github.com/PhillipAWells/logger/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/PhillipAWells/logger/actions/workflows/ci.yml)
[![Release](https://github.com/PhillipAWells/logger/actions/workflows/release.yml/badge.svg?event=push)](https://github.com/PhillipAWells/logger/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Sponsor](https://img.shields.io/github/sponsors/PhillipAWells)](https://github.com/sponsors/PhillipAWells)

| Package | Description |
| --- | --- |
| [`@pawells/logger`](packages/logger/README.md) | Structured logging for Node and the browser, with file logging in `@pawells/logger/file`. Dev builds of 5.0.0 only, so far. |

## Installation

Install the dev build. Without `@dev` you get an empty placeholder until the first release.

```bash
yarn add @pawells/logger@dev
```

To work on the repository:

```bash
yarn install
sh scripts/check.sh
```

## Usage

See the [package README](packages/logger/README.md). The behaviour is specified in [SPEC.md](SPEC.md).

## License

[MIT](LICENSE)
