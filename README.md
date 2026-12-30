# Life Log

A self-hosted journal for one person. Log lunch in a few seconds, add a photo later, and open a date on the calendar to see what happened that day.

**[Install locally](docs/installation.md)** · [Use on your phone](docs/self-hosting.md) · [User guide](docs/user-guide.md) · [Privacy](docs/privacy.md) · [Backups](docs/backup-and-restore.md) · [Troubleshooting](docs/troubleshooting.md)

| Today | Calendar | Money |
| :---: | :---: | :---: |
| ![Quick logging and a short recap](docs/screenshots/today.png) | ![A day with a recap and three records](docs/screenshots/calendar.png) | ![Income, expenses and filters](docs/screenshots/money.png) |

*These screenshots show an earlier version with fictional demo entries.*

## What you can do

- **Rate your day.** Choose Good, Mid, Below average or Memorable. See colors and monthly counts in Calendar.
- **[Search your archive](docs/search.md).** Find words in one entry or across a day. Filter by date, rating and category. Enable optional local text and photo matching for related results.
- **Log independently.** Add an expense, meal, weight or recap without filling out a daily form. Calories are optional.
- **Keep a photo diary.** Add multiple photos per day, choose a cover or browse the full gallery. Each new photo is compressed to a JPEG of at most 50,000 bytes. Keep your original images separately.
- **Review money by currency.** Filter by date, currency or category. AUD, USD, THB and LAK totals stay separate.
- **Catch up offline.** Queue changes on the device and resolve conflicting edits when you reconnect. Restore deleted items from Trash for 30 days.
- **Bring in workouts.** Optionally connect Hevy for read-only workout history.
- **Take your data with you.** Export a date range as JSON or download a ZIP with photos. Use verified snapshots for recovery.

## Quick start

Use Node.js 24 or newer with npm, Git and a POSIX shell. These commands start a local production build.

```sh
git clone https://github.com/ocean008/life-log.git
cd life-log
export LIFELOG_HOME="$HOME/.life-log"
npm ci
npm run build
npm start
```

Open [Life Log on this computer](http://127.0.0.1:3210). Keep the same `LIFELOG_HOME` in every terminal that runs the app, worker or backup commands. See [installation](docs/installation.md) for a first-run check.

**Keep the running app private.** Local mode has no password screen. Anyone with access to the local service can read and change the journal. Keep it on loopback and use [private remote access](docs/self-hosting.md) for another device. Publishing the source does not host your journal.

## How it works

Next.js and React serve a web app with an offline queue in IndexedDB. A Node.js process stores entries in SQLite and photos in a separate directory. An optional worker takes snapshots and refreshes Hevy. Dates follow Australia/Sydney time throughout the app. This release starts empty and has no spreadsheet import wizard.

## Development

Use a separate data directory for experiments. Run `npm run dev` for development, `npm run check` for TypeScript and `npm test` for the server suite. To exercise the browser flows after a production build, run the following with the development dependencies installed.

```sh
npx playwright-core install chromium webkit
npm run test:browser
npm run test:offline
```

Use synthetic records in issues and pull requests. Leave credentials, personal screenshots, exports and data directories out of Git.

## License

[MIT](LICENSE)
