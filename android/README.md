# Lunaflix for Android

Lunaflix uses the desktop server’s mobile interface, bundled with the signed app for offline use. Kotlin handles playback through Media3, picture in picture, on-device files, downloads and USB transfers. The app targets Android 16 and requires Android 9 or later.

## Set up a device

1. Enable HTTPS under **Settings → Phone access** on the PC. Check that the phone or tablet trusts its certificate and can reach the address on home Wi-Fi.
2. Open that address in Chrome on Android. After signing in, go to **Phone settings → Download Android app** and install the APK. The link appears when a build has been installed on the PC.
3. Launch Lunaflix, choose **Change PC** if necessary, then pick a profile. **Home PC** in Phone settings changes the address later. Downloads and watch history are separate for each address.

## Download a movie or episode

- **Wi-Fi** — Select the quality on the phone or tablet. The PC can send sections while it prepares a conversion. The app keeps completed and unfinished files in its own storage. Use **Downloads** to manage them. Chrome's storage is separate.
- **USB-C** — Connect with a data cable and authorize Android USB debugging on a trusted computer. Open **Library tools → Phone & tablet downloads → Send via USB-C** on the PC. Pick the device, title, quality and audio language if offered. Start the transfer. When the file is ready, unlock Android and tap **Save to Downloads**. Keep the cable connected until the PC confirms the save. You can cancel in the same desktop panel. USB debugging can be turned off afterward.
- **Files** — For a video already copied to Android, use **Open from USB or Files** in Downloads. The app links that file in place. Removing the link leaves the original file alone. These independent files do not sync progress with the PC.

**Original** preserves the file and requires device support for its codecs. For compatible sources the PC can prepare SDR, HDR10 or RTX HDR copies. HDR output and Dolby audio depend on the source, device, decoder and audio output. USB and Wi-Fi both include available text subtitles. Use **Downloads → Storage & sync → Sync subtitles** on home Wi-Fi to refresh them without downloading the video again. Image subtitles such as PGS are not converted to text.

Android 1.1 checks the home PC once on a cold start with Wi-Fi. An available update appears with **Update** and **Later** buttons. You can also use **Phone settings → Check Android updates**. If the browser shows the Lunaflix install page, tap **Download for Android**. You can open this page directly by adding `/android` to your PC’s HTTPS address. Open **Lunaflix.apk** from your browser’s downloads and choose **Update**. Keep the existing app installed to retain your downloads.

## Build and install on Windows

Use JDK 17, Gradle 8.13, Android SDK platform 36, Build Tools 35.0.0 and Platform Tools. Set `JAVA_HOME` and `ANDROID_HOME`, and put Gradle on PATH or pass `-Gradle` to the build script. From the repo root run the following in PowerShell.

```powershell
.\android\Build.ps1
.\Install.ps1 -AndroidBundle .\runtime\android-release -AndroidPlatformTools "$env:ANDROID_HOME\platform-tools"
```

For a private build, `-HomeDirectory` can point to a directory containing `home.txt` with the home HTTPS origin, with no path or credentials. This address is included in the APK. Keep private builds out of Git.

The build runs Android unit tests and verifies the signed package. The first build creates a local signing key under `%USERPROFILE%\.android\lunaflix`. Preserve the key and its Windows user-protected password for updates. Increase the version code for a new release. Updating the installed desktop app alone leaves the previous Android package in place.
