#!/usr/bin/env bash
# Local Nextcloud + Tables for end-to-end tests: PHP built-in server, SQLite.
# Not for production. Needs PHP 8.2+ with the usual Nextcloud extensions, git and curl.
#
#   NC_VERSION=v35.0.3 TABLES_VERSION=v2.5.0 test/e2e/setup-nextcloud.sh /tmp/nc
#   php -S 127.0.0.1:8090 -t /tmp/nc/server      (with PHP_CLI_SERVER_WORKERS=6)
#
# Installs this repository's app from build/ (run `npm run package:nextcloud` first)
# into custom_apps/, like the official Docker image. Creates the user alice.
set -euo pipefail
DIR=${1:?target directory}
NC_VERSION=${NC_VERSION:-v35.0.3}
TABLES_VERSION=${TABLES_VERSION:-v2.5.0}
ADMIN_PASS=${ADMIN_PASS:-Admin-Pass-123}
ALICE_PASS=${ALICE_PASS:-Alice-Pass-123}
REPO=$(cd "$(dirname "$0")/../.." && pwd)

mkdir -p "$DIR"
cd "$DIR"
git clone --depth 1 --branch "$NC_VERSION" https://github.com/nextcloud/server.git server
git -C server submodule update --init --depth 1 3rdparty
curl -fsSL -o tables.tar.gz "https://github.com/nextcloud-releases/tables/releases/download/$TABLES_VERSION/tables-$TABLES_VERSION.tar.gz"
tar -xzf tables.tar.gz -C server/apps/
mkdir -p data server/custom_apps
cd server
php occ maintenance:install --database sqlite --admin-user admin --admin-pass "$ADMIN_PASS" --data-dir "$DIR/data"
php -r '
$f = "config/config.php"; include $f;
$CONFIG["apps_paths"] = [
  ["path" => getcwd() . "/apps", "url" => "/apps", "writable" => false],
  ["path" => getcwd() . "/custom_apps", "url" => "/custom_apps", "writable" => true],
];
$CONFIG["trusted_domains"][] = "localhost";
file_put_contents($f, "<?php\n\$CONFIG = " . var_export($CONFIG, true) . ";\n");'
php occ app:enable tables
OC_PASS="$ALICE_PASS" php occ user:add --password-from-env --display-name="Alice Chen" alice
tar -xzf "$REPO"/build/tables_offline-*.tar.gz -C custom_apps/
php occ app:enable tables_offline
php occ status
