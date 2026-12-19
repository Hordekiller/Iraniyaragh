#!/bin/sh
# Keep glibc and OpenSSL 3 for the native modules compiled on Bookworm.
# Only the official Node binary is copied from the toolchain image.
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y --no-install-recommends upgrade
apt-get install -y --no-install-recommends tini ca-certificates openssl libstdc++6
rm -rf /var/lib/apt/lists/*
# Preserve the node uid/gid used for application files and mounted volumes.
usermod -l node -d /home/node -m ubuntu
groupmod -n node ubuntu
test "$(id -u node)" = 1000
test "$(id -g node)" = 1000
node --version
/usr/bin/tini --version
