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
<p>The current published beta is v{{ data.beta.version }}. Choose your platform:</p>
<ul>
  <li v-for="link in data.beta.links" :key="link.url"><a :href="link.url" target="_blank" rel="noreferrer">{{ link.label }}</a></li>
</ul>
</template>
<p v-else>No beta download is available in this listing. Check <a :href="data.releasesUrl" target="_blank" rel="noreferrer">GitHub Releases</a>.</p>

### macOS

V2 requires macOS 13 or later. Choose the Apple silicon or Intel disk image and move HackDesk to Applications.

For an unsigned build downloaded from the official repository, remove its quarantine attribute:

```sh
xattr -dr com.apple.quarantine "/Applications/HackDesk.app"
```

If macOS still blocks launch, try opening HackDesk once. Then open **System Settings → Privacy & Security → Open Anyway**, authenticate, and confirm **Open**.

#### Download with GitHub CLI

Install [GitHub CLI](https://cli.github.com/) and sign in with `gh auth login`. Set `version` to the published beta shown above and `arch` to `arm64` for Apple silicon or `x64` for Intel.

```sh
version=2.0.0-beta.14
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

Download the x64 AppImage and allow it to run. Replace the example name with your downloaded file:

```sh
chmod +x ./hackdesk_download.AppImage
./hackdesk_download.AppImage
```

## Update a beta

Save open notes, quit HackDesk, and download the next beta manually. V2 reuses the settings folder at `~/.hackdesk` or `%USERPROFILE%\.hackdesk`.

If upgrading from beta.4 or earlier, save all edits before closing the old version. Beta.4 cannot restore unsaved edits to existing notes after restart.

Save your work and back up your app data before downgrading. Versions before beta.10 cannot restore newer tabs, panes, or drafts. Versions before beta.13 cannot read the new multi-folder settings.

V0.1.x does not update to v2 automatically. Install the v2 beta separately, following the platform steps above.

## Try a main preview

[GitHub Releases](https://github.com/EastSun5566/hackdesk/releases) also lists `main-<commit>` previews after CI passes. These builds include newer changes, are unsigned, and require manual installation and updates. Choose a published beta when you do not need a specific main change.

## Legacy releases

The stable download channel currently contains the older v0.1 series. Its installers and package-manager entries are separate from v2 beta downloads.

<template v-if="data.stable">
<p>The listed stable release is v{{ data.stable.version }}.</p>
<ul>
  <li v-for="link in data.stable.links" :key="link.url"><a :href="link.url" target="_blank" rel="noreferrer">{{ link.label }}</a></li>
</ul>
</template>
<p v-else>Find older releases on <a :href="data.releasesUrl" target="_blank" rel="noreferrer">GitHub Releases</a>.</p>

### macOS legacy install

The Homebrew cask currently installs v0.1.5, not the v2 beta. Trust the official tap, install it, then remove quarantine:

```sh
brew trust --tap eastsun5566/hackdesk && brew install --cask eastsun5566/hackdesk/hackdesk
xattr -dr com.apple.quarantine "/Applications/HackDesk.app"
```

If needed, use the **Open Anyway** steps above. Only use these overrides for official HackDesk downloads.

### Windows legacy install

For the older Windows package, use:

```sh
winget install EastSun5566.HackDesk
```

Report installation problems on [GitHub Issues](https://github.com/EastSun5566/hackdesk/issues). See the [Code signing policy](./code-signing-policy.md) for current signing status.
