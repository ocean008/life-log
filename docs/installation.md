# Install Life Log

[Home](../README.md) · [Next — use another device](self-hosting.md)

Use a computer you trust with your journal. The server needs a writable, persistent disk. The examples use a macOS or Linux terminal.

## 1. Check your tools

```sh
node --version
npm --version
git --version
```

Install [Node.js](https://nodejs.org/) version 24 or later and [Git](https://git-scm.com/) if any command is missing. Node includes npm. Install the full dependency set because the worker and backup tools use TypeScript.

## 2. Choose storage and start

```sh
git clone https://github.com/ocean008/life-log.git
cd life-log
export LIFELOG_HOME="$HOME/.life-log"
npm ci
npm run build
npm start
```

Leave that terminal open. Visit [http://127.0.0.1:3210](http://127.0.0.1:3210) on the same computer. Choose a new directory outside the checkout for a first install. Without the variable, the default is `~/Library/Application Support/LifeLog`, even on Linux.

## 3. Verify persistence

1. In **Today**, choose **Recap**, write “First test” and save.
2. Wait for **Synced**. Press Ctrl+C in the terminal, then run `npm start` again.
3. Open the same address in a fresh browser profile. Confirm the recap appears, then move it to Trash.

If the entry is missing, check your data directory before adding more entries. A new shell needs the export again. See [troubleshooting](troubleshooting.md).

## 4. Optional background work

From the repository in another terminal, run the worker with the same data directory.

```sh
export LIFELOG_HOME="$HOME/.life-log"
npm run worker
```

Keep one worker per directory. It checks every five minutes, makes a daily snapshot after 02:00 Sydney time and attempts an hourly refresh when Hevy is configured. It stops when the process exits. For unattended use, configure a process supervisor with the same working directory and environment. Plan [off-device copies](backup-and-restore.md) before relying on local snapshots.

## Updating

Make and verify a snapshot first. Stop both processes, run `git pull --ff-only`, `npm ci` and `npm run build`, then restart them with the same environment. Check a known entry and refresh each browser online.
