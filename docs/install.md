---
description: "Download the HackDesk v2 beta for macOS, Windows, or Linux, open the unsigned build, and update between betas."
outline: deep
---

<script setup>
import { data } from './release.data.ts'
</script>

# Install HackDesk

Betas are unsigned and use manual updates.

[Install with an agent](./install-agent.md) · [Legacy releases](#legacy-releases)

<div v-if="data.notice" class="warning custom-block">
  <p class="custom-block-title">Download information</p>
  <p>{{ data.notice }} <a :href="data.releasesUrl" target="_blank" rel="noreferrer">Check GitHub Releases</a> for current downloads.</p>
</div>

## Download the v2 beta

<llm-only>

Read the [official release listing](https://api.github.com/repos/EastSun5566/hackdesk/releases) for current assets. Use a published `v2.0.0-beta.<number>` tag, not GitHub's latest stable release. Follow [Install with an agent](./install-agent.md) to select and verify the download.

</llm-only>

<template v-if="data.beta">
<p>HackDesk v{{ data.beta.version }} · <a :href="data.beta.htmlUrl" target="_blank" rel="noreferrer">Release notes</a></p>
<ul>
  <li v-for="link in data.beta.links" :key="link.url"><a :href="link.url" target="_blank" rel="noreferrer">{{ link.label }}</a></li>
</ul>
</template>
<p v-else>Find the beta on <a :href="data.releasesUrl" target="_blank" rel="noreferrer">GitHub Releases</a>.</p>

<p v-if="data.beta">For the latest published beta and its release notes, see <a :href="data.releasesUrl" target="_blank" rel="noreferrer">GitHub Releases</a>.</p>

### macOS

V2 requires macOS 13 or later. Choose the Apple silicon or Intel disk image and move HackDesk to Applications.

For an unsigned build from the official repository, remove the quarantine attribute.

```sh
xattr -dr com.apple.quarantine "/Applications/HackDesk.app"
```

If macOS still blocks launch, try opening HackDesk once. Then open **System Settings → Privacy & Security → Open Anyway**, authenticate, and confirm **Open**.

#### Download with GitHub CLI

Install [GitHub CLI](https://cli.github.com/) and sign in with `gh auth login`. Replace `PUBLISHED_VERSION` with the beta version shown above, without the leading `v`. Use `arm64` for Apple silicon or `x64` for Intel.

```sh
version=PUBLISHED_VERSION
arch=arm64
archive="HackDesk-$version-$arch.zip"
directory="./hackdesk-beta-$version-$arch"
gh release download "v$version" --repo EastSun5566/hackdesk \
  --pattern "$archive" --dir "$directory" &&
  ditto -x -k "$directory/$archive" "$directory"
```

Quit HackDesk, then move the extracted `HackDesk.app` to Applications. If macOS blocks launch, follow the steps above.

### Windows

Download and run the x64 installer. An unsigned beta can show a Microsoft Defender SmartScreen warning. For the official download, choose **More info → Run anyway** to continue.

### Linux

Download the AppImage for your processor: `x86_64` for most PCs, `arm64` for Arm machines such as a Raspberry Pi 5 or a Snapdragon laptop (`uname -m` prints `aarch64` there). Save it under a name without a version number, then make it executable. Replace the example filename with your download.

```sh
mkdir -p ~/Applications
mv ./hackdesk_download.AppImage ~/Applications/HackDesk.AppImage
chmod +x ~/Applications/HackDesk.AppImage
~/Applications/HackDesk.AppImage
```

Stable releases name the files `HackDesk-x86_64.AppImage` and `HackDesk-arm64.AppImage`, without a version number, and update them in place. Beta file names include the version. If the name of your file contains a version number, an update saves the new version under a new name and deletes the old file, so the `hackdesk` command and launchers you made yourself that point to the old name stop working.

To open HackDesk from your applications menu, choose **Settings → General → Add to Menu**. HackDesk writes `hackdesk.desktop` to `~/.local/share/applications` and keeps it pointing at the AppImage when an update renames the file. On Wayland desktops that let apps register global shortcuts (KDE Plasma, GNOME 48 and later), the Quick Hack shortcut needs this entry: start HackDesk from the menu so the desktop can tell which app asks for the shortcut.

If it stops with "AppImages require FUSE to run", install FUSE 2. Ubuntu 22.04 and later do not include it by default. On Ubuntu 24.04, run `sudo apt install libfuse2t64`; on Ubuntu 22.04, run `sudo apt install libfuse2`.

#### Debian and Ubuntu

On Debian, Ubuntu, and other distributions that install packages with `apt`, you can install the `.deb` instead: `amd64` for most PCs, `arm64` for Arm machines. Replace the example filename with your download, and keep the `./`.

```sh
sudo apt install ./hackdesk_download.deb
```

It installs HackDesk in `/opt/HackDesk` and adds it to the applications menu; right-click it there for **Quick Hack**. Release candidates and stable releases update the `.deb` themselves: once an update has downloaded, quitting HackDesk asks for your password to install it. For a beta, install the next beta's `.deb` the same way. To uninstall, run `sudo apt remove hackdesk`.

## Open Markdown files

HackDesk is offered for Markdown files (`.md`, `.markdown`) in your file manager's **Open With** menu. It does not replace the app that opens them when you double-click: make HackDesk the default there if you want it.

- macOS: in Finder, choose **Open With → HackDesk**. **Get Info → Open with → Change All** makes it the default.
- Windows: in File Explorer, choose **Open with → HackDesk**, or **Choose another app** with **Always** to make it the default.
- Linux: the `.deb` and the menu entry from **Add to Menu** list HackDesk for `text/markdown` files. A desktop that has no default app for Markdown may use HackDesk for them.

When the file is in a folder that HackDesk shows, HackDesk opens the note there. Otherwise HackDesk adds the file's folder to the sidebar and opens the note in it.

## Update a beta

Save open notes, quit HackDesk, and download the next beta manually. V2 reuses the settings folder at `~/.hackdesk` or `%USERPROFILE%\.hackdesk`.

Save your work and back up your app data before downgrading. Versions before beta.10 cannot restore newer tabs, panes, or drafts. Versions before beta.13 cannot read the new multi-folder settings.

V0.1.x does not update to v2 automatically. Install the v2 beta separately, following the platform steps above.

## Try a main preview

Find unsigned `main-<commit>` builds on [GitHub Releases](https://github.com/EastSun5566/hackdesk/releases). Install and update them manually.

## Legacy releases

Use these downloads for HackDesk v0.1.

<template v-if="data.stable">
<p>The listed stable release is v{{ data.stable.version }}.</p>
<ul>
  <li v-for="link in data.stable.links" :key="link.url"><a :href="link.url" target="_blank" rel="noreferrer">{{ link.label }}</a></li>
</ul>
</template>
<p v-else>Find older releases on <a :href="data.releasesUrl" target="_blank" rel="noreferrer">GitHub Releases</a>.</p>

### macOS legacy install

The Homebrew cask installs v0.1.5. Trust the official tap, install the app, then remove quarantine.

```sh
brew trust --tap eastsun5566/hackdesk && brew install --cask eastsun5566/hackdesk/hackdesk
xattr -dr com.apple.quarantine "/Applications/HackDesk.app"
```

If needed, use the **Open Anyway** steps above. Only use these overrides for official HackDesk downloads.

### Windows legacy install

Install v0.1 with WinGet.

```sh
winget install EastSun5566.HackDesk
```

Report installation problems on [GitHub Issues](https://github.com/EastSun5566/hackdesk/issues). See the [Code signing policy](./code-signing-policy.md) for current signing status.
