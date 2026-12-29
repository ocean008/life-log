# Back up and restore

[Home](../README.md) · [Installation](installation.md) · [Privacy](privacy.md)

A snapshot contains a consistent SQLite copy, referenced photos, any archived originals and a manifest of file checksums. The Hevy key, browser queue and server configuration are separate. Wait for **Synced** on each device before relying on a snapshot.

## Take and verify a snapshot

Run these commands in the checkout with your actual data directory. The first command assumes the path from the installation guide.

```sh
export LIFELOG_HOME="$HOME/.life-log"
id=$(npm run --silent backup -- snapshot) &&
snapshot="$LIFELOG_HOME/snapshots/$id" &&
npm run backup -- verify "$snapshot"
```

Look for **Verified entries** and a plausible count. Copy the entire snapshot folder to a separate encrypted device. Run the same verify command using the path to that copy. A local snapshot cannot protect you against loss of the host.

The [worker](installation.md) creates local snapshots. It does not move them off the host or prune old copies. Monitor free disk space. **Waiting to copy** counts snapshots without a copy receipt. Manually copying a folder does not generate a receipt.

## Rehearse a restore

Only use snapshots you trust. Checksums help detect damage but cannot establish who supplied a backup. From the same terminal, restore to a path that does not exist.

```sh
target="$HOME/life-log-restore-test"
npm run backup -- restore "$snapshot" "$target"
```

1. Compare **Restored entries** with the verified count. Leave the original data directory intact.
2. Stop the web process and worker. For a local installation, run `LIFELOG_HOME="$target" npm start`. For a remote host keep its access controls in place.
3. Use a fresh browser profile so pending edits from another copy cannot replay. Check a known date, photo and amount.
4. Stop the test server. Restart the original processes with the original path. For a real recovery instead, configure both processes to use the restored path and reconnect Hevy if needed.

For an off-device recovery, set `snapshot` to the copied directory before restoring. A JSON or ZIP download cannot be used with the snapshot restore command.
