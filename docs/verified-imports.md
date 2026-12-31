# Verified video imports on Windows

An optional local download manager can release a finished download when
Lunaflix verifies its final library copy. The same signal covers automatic
and manual imports from Downloads. Staging an inbox copy, importing a
subtitle, or failing verification creates no signal.

## Enable the handoff

The companion creates an ordinary directory at
`%LOCALAPPDATA%\Lunaflix\Verified Imports` and an empty file named
`enabled` inside it. Remove the marker to disable the handoff. Lunaflix
ships with it off. The app never needs a torrent client password or a
network connection for this feature.

## Consume a notice

Each notice is an empty file named
`<key>.<source-change-ms>.<verified-ms>.ready`.

- The key is the lowercase hexadecimal SHA-256 digest of the absolute
  Windows source path in lowercase, a single line feed, and the decimal
  byte length, encoded together as UTF-8. Use the original path in
  Downloads even when the library file has a different name.
- Both times are Unix milliseconds. The first is the source snapshot's
  rounded-down `ctimeMs`. Use these times to reject old or replaced jobs.
- Check the exact selected files and completion state in the client. A
  single video can be part of a season pack. Stop seeding if necessary,
  and keep the entry until every selected video has been verified.
  For qBittorrent, remove only that entry with `deleteFiles=false`.

The companion acknowledges the notice by renaming or removing the
marker. Lunaflix waits up to 1.5 seconds before checking the source again
and applying its usual Downloads cleanup. Unacknowledged notices can be
processed later. The companion manages expiry. Treat the queue as private
local data and keep it out of synced folders.
