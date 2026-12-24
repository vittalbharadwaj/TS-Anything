#!/bin/sh
set -eu
umask 022
cd "$(dirname "$0")/../.."
out=${1:-"$PWD/release"}
mkdir -p "$out"
out=$(realpath "$out")
version=$(node -p 'require("./packages/cli/package.json").version')
arch=$(dpkg --print-architecture)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/DEBIAN" "$stage/usr/lib" "$stage/usr/bin"
pnpm pack:release "$out"
pnpm --offline --filter ts-anything deploy --prod "$stage/usr/lib/ts-anything"
sed -e "s/@VERSION@/$version/" -e "s/@ARCH@/$arch/" packaging/debian/control.in > "$stage/DEBIAN/control"
ln -s ../lib/ts-anything/dist/index.js "$stage/usr/bin/ts-anything"
chmod -R a+rX "$stage"
chmod 0755 "$stage/usr/lib/ts-anything/dist/index.js"
dpkg-deb --root-owner-group -Zxz -z4 --build "$stage" "$out/ts-anything_${version}_${arch}.deb"
