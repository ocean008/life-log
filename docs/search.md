# Search your archive

[Home](../README.md) · [User guide](user-guide.md) · [Privacy](privacy.md)

Open **Calendar → Search**. Use **Entries** to find every word in one record, or **Days** to combine records on a date. For example, a workout mentioning “gym” and a separate meal mentioning “chicken” match “gym chicken” in Days. Open a result to see its source.

Use **Filters** with or without a query. Try a month and a day rating, or narrow expenses by currency and amount. Filters apply before the app groups records by day. When offline, you can still search records saved on this device.

## Optional local text and photo search

The standard install supports exact search and filters. To find similar wording or photos by subject, run a separate local process on the same computer. It uses MiniLM for English text and CLIP for images. Matches can be wrong. Check the linked entry or photo before relying on them.

Start the app first and open it once to initialize the data directory. Use the same LIFELOG_HOME as the app. The example assumes the [quick start](../README.md#quick-start) path, a POSIX system with Unix sockets, curl, and Python 3.11 with venv. Use a platform with compatible PyTorch wheels.

From the repository root in a separate terminal, run the following setup once. The model download uses public Hugging Face repositories and checks the files against the pinned hashes. Allow about 700 MiB for weights plus space for Python packages and the index.

```sh
export LIFELOG_HOME="$HOME/.life-log"
python3.11 -m venv .venv
.venv/bin/python -m pip install -r models/requirements.txt
.venv/bin/python models/setup.py "$LIFELOG_HOME/weights"
```

Start the search process with the following commands. Keep it running alongside the web app. The scheduled backup and workout worker is separate.

```sh
export LIFELOG_HOME="$HOME/.life-log"
touch "$LIFELOG_HOME/search.enabled"
.venv/bin/python models/worker.py "$LIFELOG_HOME" "$LIFELOG_HOME/weights"
```

The first run builds an index from active records. Leave time for indexing before testing a related term or photo. New synced entries are indexed in the background. If the worker is unavailable, exact results remain available.

## Stop or rebuild

Remove the enable flag with `rm -f "$LIFELOG_HOME/search.enabled"` and wait for the worker to exit. To rebuild, move only `search.sqlite` out of the data directory while the worker is stopped, then restart it as above. Treat the old index as private. Never remove the main `life.sqlite` file.

The worker uses local model files at runtime. Keep the data directory, its socket and the derived index private. After a snapshot restore, rebuild the index from the restored records and point the app and search process at the same location.
