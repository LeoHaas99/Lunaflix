# Working on Lunaflix

For changes requested by the repository owner, publish the finished work to `origin/main` and update the owner's local Windows installation unless the owner asks otherwise.

- Make app changes in this checkout. Run `npm test` on Windows and check the behavior you changed.
- Review the diff and commit only the files for the task. Keep credentials, local settings, library data, cached artwork, backups, and media out of Git.
- Push the commit and verify it on GitHub. If a change remains local, tell the owner.
- Install app changes into the existing local Lunaflix installation using `Install.ps1`. Restart the installed app as needed and verify the running installation serves the updated behavior. Handle the deployment yourself and report any blocker.
