#!/usr/bin/env bash
# Pulls one image. Each try is bounded to 180 seconds. At most 3 tries.
set -u
image="${1:?usage: pull-image.sh <image>}"
for try in 1 2 3; do
  started=$SECONDS
  if timeout 180 docker pull "$image"; then
    echo "docker pull took $((SECONDS - started))s (try $try of 3)"
    exit 0
  fi
  echo "docker pull failed after $((SECONDS - started))s (try $try of 3)" >&2
done
exit 1
