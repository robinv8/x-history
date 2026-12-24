#!/usr/bin/env bash
# Build and verify an offline release candidate. Never upload here.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 store/release.py pack
