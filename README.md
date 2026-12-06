# Lunaflix

Lunaflix is a Windows movie and TV library for a local drive. Browse by title, director or collection, then play a file in MPC-BE. Each viewer gets their own watch history.

**Install.** Install [Node.js 24 or later](https://nodejs.org/en/download) and [MPC-BE](https://github.com/Aleksoid1978/MPC-BE/releases). Download this repo, extract it and run `Install.cmd`. Open Lunaflix from Start. In Settings, choose your media folders and connect TMDB if you want cover art.

**Recover on another PC.** Let OneDrive sync your `Lunaflix Backups` folder, then run `Install.cmd -Restore` before opening the app. This restores the latest database and cached artwork into an empty data folder. Reconnect your media drive and enter your TMDB token again. For a different backup location, pass `-BackupFolder "D:\Lunaflix Backups"`.

**Test.** Run `npm test` on Windows. No package installation is needed.

For a personal Letterboxd shortcut, pass `-LetterboxdProfile yourname` at install time.
