# Lunaflix

Lunaflix is a Windows movie and TV library for a local drive. Browse by title, director or collection, then play a file in MPC-BE. Each viewer gets their own watch history.

**Install.** Install [Node.js 24 or later](https://nodejs.org/en/download) and [MPC-BE](https://github.com/Aleksoid1978/MPC-BE/releases). Download this repo, extract it and run `Install.cmd`. Open Lunaflix from Start. In Settings, choose your media folders and connect TMDB if you want cover art.

**Recover on another PC.** Let OneDrive sync your `Lunaflix Backups` folder, then run `Install.cmd -Restore` before opening the app. This restores the latest database and cached artwork into an empty data folder. Reconnect your media drive and enter your TMDB token again. For a different backup location, pass `-BackupFolder "D:\Lunaflix Backups"`.

**Test.** Run `npm test` on Windows. No package installation is needed.

**Browsing defaults.** In **Settings → Browsing defaults**, select **Movies · Titles**, **Movies · Directors**, **TV shows** or **Collections**. Each view has its own watched filter and sort order. You can edit several views before saving. An existing profile starts with its previous choices in all four views. New profiles start with **Unwatched** and **Oldest first**. Director and collection names stay alphabetical. Their sort order applies to the titles inside each shelf. While browsing, **Reset filters** restores the current view’s defaults.

**Continue watching.** If you leave a queued TV episode before two minutes, it stays on Home as **Up next**. At two minutes it becomes **Resume** with your saved position. Sampling a new show or resetting an episode’s position still leaves it off Home. Movie playback is unchanged.

**Directors.** Movie covers show the credited TMDB directors. Lunaflix automatically builds director shelves for matched movies, including files in the library root. Co-directed movies can appear on multiple shelves and keep one copy. Existing co-director choices are respected. If no credit is available, a named library folder can supply a director. Other movies stay in **Titles** until matched. To include directors with only one movie, turn on **Settings → Browsing defaults → Movies · Directors → Show directors with only one movie**. You can also change it temporarily in **Filters**. The count uses distinct films across your whole library, regardless of watched status.

To explore a director’s other movies, turn on **Show movies missing from my library** in **Movies → Directors → Filters**. It starts off for every profile. **Feature films** is the initial selection. It uses TMDB’s reported runtime (over 40 minutes) and excludes known shorts, TV movies, TV specials and recognizable collections of short films. Choose **All directing credits** to include these and movies with an unknown runtime. **Hide unreleased movies** starts on independently. It shows movies whose TMDB release date is today or earlier and whose status, when given, is released. Turn it off to include upcoming or undated titles within the chosen film type. These filters affect missing movies only. Save your preferences in **Settings → Browsing defaults → Movies · Directors**.

Opening a director’s shelf compares those credits with your entire indexed movie library. Under **All** or **Unwatched**, missing titles have a small **Not in library** label. Their covers appear dimmed and grayscale. Hover over a cover or focus it with the keyboard or TV remote to see its original colors at full opacity. Movies you own have no availability label. In a missing movie’s details, **Search The Pirate Bay** opens Brave with the movie title and, when available, its year. The details stay open in Lunaflix. Nothing is downloaded or added. TMDB results are saved for seven days. Use **Refresh** inside the shelf to check TMDB immediately. If the check fails, previously saved results remain available.

**Release dates.** With TMDB connected, Lunaflix saves release dates for films and first air dates for series, including existing matches. Movie cards and browsing previews show the year. Open a title to see its full date when available. **Oldest first** and **Newest first** use the full date. A title with only a year follows dated titles in that year. Titles with no year or date come last.

**Watched films.** A small eye in your theme accent marks the lower-right corner of each watched movie cover. The title and preview keep their usual layout.

**Import films.** Open **Import from Downloads**. Enable **Multi-select** to review several films together. Each film has its own destination. With TMDB connected, a confident match with one director selects that director’s folder, including a new folder if needed. For a co-directed film, choose the folder that will hold the file. The other directors are checked under **Also show under**. Leave them checked to list the same copy on their shelves, or uncheck any you want to leave out. You can also choose the library root, an existing folder, or a new folder. The director credit is independent of where the file is stored. Subtitles follow their selected film. Replacing a version keeps its current location and listings. Files transfer only after you approve.

For a personal Letterboxd shortcut, pass `-LetterboxdProfile yourname` at install time.
