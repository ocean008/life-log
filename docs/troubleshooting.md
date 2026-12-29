# Troubleshooting

[Home](../README.md) · [Installation](installation.md) · [Private access](self-hosting.md)

**Protect pending entries first.** Avoid clearing browser storage, uninstalling the app or starting a second journal until you know where your records are.

| Symptom | First checks |
| --- | --- |
| The build fails or SQLite is unavailable | Check `node --version` for Node 24 or newer. Run `npm ci` in the checkout and rebuild on the target machine. |
| The page will not open | Check the terminal running `npm start`. Use port 3210. On a phone, use the private HTTPS address. The loopback address points to the phone itself. |
| The page opens but the API returns 403 | Check that both remote variables are set correctly for Serve, or both unset in local mode. Use the expected hostname and login. |
| The journal looks empty after restarting | Confirm the user account and `LIFELOG_HOME` in the startup environment. Check for the expected SQLite file before adding entries. |
| A change stays pending | Reconnect, open the same app on the original device and tap sync status. Resolve any conflicting edits. Keep the app open until synced. |
| Offline reopening fails | Open the production build online over HTTPS or loopback. Allow site storage and service workers. A private browsing session may discard local data. |
| A day seems shifted | Dates and worker schedules use Australia/Sydney time. Review the date in Calendar and edit manual entries as needed. |
| Hevy is out of date | Confirm the key, check network access and refresh in Settings. Check that the worker uses the same directory as the web process. |
| A snapshot fails | Check available disk space, permissions and the data path. Follow the [recovery guide](backup-and-restore.md) to verify an earlier copy. Never overwrite the only copy. |

When reporting a bug, include the operating system, browser, Node major version and steps using made-up entries. Review the [privacy checklist](privacy.md) before posting anything publicly.
