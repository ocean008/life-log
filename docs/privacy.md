# Privacy and data handling

[Home](../README.md) · [Private access](self-hosting.md) · [Recovery](backup-and-restore.md)

Life Log is designed for one person on trusted devices. The public repository contains source and fictional examples. Your running copy creates a separate private archive.

| Location | What it can contain | How to protect it |
| --- | --- | --- |
| Server data directory | SQLite records, photos, snapshots and an optional Hevy key | Use a dedicated user, restricted permissions and disk encryption. |
| Browser profile | Cached records, pending edits and unsynced photos in IndexedDB, preferences and cached app files | Use a locked device and a private user account. |
| Downloads and backup media | Journal text, financial data, workouts and images | Use encrypted storage and check what you share. |

Day ratings and pending rating edits also use browser local storage. Clearing a rating removes it from active views. Server operation history and earlier snapshots can retain prior values.

[Optional search](search.md) creates a local index from text and photos. Protect it like the journal itself. Model setup downloads public files. Queries use local processing, and the app can search cached records without the model worker.

## Who can read the log?

Local mode relies on the security of your computer. It has no separate account password. Any process with access to your local service or data can potentially read the journal. The app does not provide end-to-end encryption. Keep port 3210 off the LAN and public internet. Use the [private access guide](self-hosting.md) for remote devices.

When you enable Hevy, the server contacts the Hevy API using your key. The Settings form saves it as a restricted file named `hevy.key`. The server can also use `HEVY_API_KEY`. Forgetting a file-based key does not unset an environment variable. Remove both and revoke the key with the provider if exposed.

## What happens when I delete something?

Trash allows recovery for 30 days. After that, recovery through the app expires. Database records, image files, earlier snapshots and downloaded exports may remain. This is not secure erasure. Before retiring a device, let changes sync, verify another copy and clear that device’s site data.

## Before contributing or asking for help

- Use fictional entries in a fresh data directory and a separate browser profile. Check the whole screenshot including browser chrome and notifications.
- Never attach a real database, export, environment file, private hostname, login, key, backup or personal log. Replace examples with placeholders.
- Review `git status --short`, `git diff --cached --stat` and `git diff --cached`. Inspect binary files separately. Ignore rules cannot protect already tracked files.
- Check your Git author and committer identities. Use a GitHub noreply address if you want to hide your personal email.
