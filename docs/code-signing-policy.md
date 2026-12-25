---
description: "How HackDesk releases are signed and approved, the current unsigned beta status, and what the app sends over the network."
---

# Code signing policy

## Current status

Published v2 betas and main previews are unsigned and use manual updates.
Windows test signing has passed; the Foundation production certificate is pending
setup review. Test-certificate artifacts are not release downloads.

Free code signing provided by [SignPath.io](https://signpath.io), certificate by
[SignPath Foundation](https://signpath.org). Production use is subject to Foundation
review and certificate availability.

## Responsibilities and release approval

| Role | Member | Responsibility |
| --- | --- | --- |
| Committer and reviewer | [Michael Wang (@EastSun5566)](https://github.com/EastSun5566) | Maintain the repository and review contributor changes, including dependencies, build scripts, and CI configuration. |
| Release approver | [Michael Wang (@EastSun5566)](https://github.com/EastSun5566) | Review the source commit and signing request, then manually approve production signing in SignPath. |

The intended production policy requires trusted builds from this repository and
manual approval by the release approver. Production signing is not enabled yet.

## Privacy and network behavior

Opening a Local Vault keeps its files on your computer.

- **HackMD:** Connecting an account sends its API token to `api.hackmd.io` for
  authentication. With a token configured, HackDesk can automatically fetch account
  and team information, including while a local vault is selected. Remote workspace
  browsing fetches notes and folders; saving remote notes and uploading images sends
  the selected content to HackMD. Showing an image uploaded to HackMD, in any note,
  asks HackMD for a short-lived image token and sends it with the image request to
  `hackmd.io`. Its [privacy policy](https://hackmd.io/s/privacy)
  applies. You can disconnect the account by forgetting the configured token.
- **AI writing:** Providers are off by default. Enabling Codex or Claude lets
  HackDesk run that installed CLI with its existing sign-in. AI actions send
  the selected text (or whole note), note title, nearby context and instructions
  through the CLI to its configured provider. **Ask Your Notes** sends your question,
  its earlier questions and answers, and the matching passages and titles of up to
  eight notes from the current workspace's offline copies the same way. Provider checks can contact the
  service for account, model and usage information. HackDesk disables tool use
  for these writing requests. OpenCode, Gemini CLI and GitHub Copilot work the
  same way. They may start the MCP servers you set up in them, though a request cannot
  use those tools, and may keep a record of the request. Apple
  Intelligence is the exception: macOS runs its model on this Mac, so AI actions do not
  send the text to a service. HackDesk does not use it for **Ask Your Notes**. For the
  other providers, their account terms and data controls apply;
  see the [OpenAI privacy policy](https://openai.com/policies/privacy-policy/) and
  [Anthropic privacy policy](https://www.anthropic.com/legal/privacy).
- **Agent access:** Off by default. Turning it on in **Settings → AI** lets coding
  agents on this computer use a local API that listens only on `127.0.0.1`, with a
  token in `~/.hackdesk/agent-bridge.json` that only your user account can read and
  that changes each time HackDesk starts. HackDesk rejects requests from web
  pages. An agent can list workspaces, search and read Local Vault notes and
  cached HackMD notes, and see your open tabs. It can also read the active note,
  including unsaved text and your selection, open drafts, and propose edits. HackDesk
  sends nothing to the network for this; what an agent reads goes to that agent and
  its provider under your terms with them. The optional `hackdesk` command uses the
  same local API with the same token; installing it only adds a link (on Linux, a
  copy of the script) at `~/.local/bin/hackdesk`. See [Work with coding agents](./agents.md).
- **Offline copies and search:** HackDesk keeps the HackMD notes you open, the
  workspace lists it showed, and a text index of the active Local Vault in
  `~/.hackdesk/cache`, readable only by your user account and not encrypted, like
  the vault's own files. These copies and the search index stay on your computer. HackMD copies are removed when
  you disconnect HackMD, change the token, or sign in as another account, and you
  can turn them off or clear them in **Settings → General → Offline and search**.
- **Dictation:** Off by default and available on macOS 26 or later, Windows, and
  Linux. HackDesk records the microphone only while you dictate, and the speech is
  recognized on your computer: by macOS, or on Windows and Linux by a model that
  runs inside HackDesk. HackDesk keeps the audio in memory only; it does not save or
  send it. On macOS, downloading a dictation language fetches its speech model from
  Apple; see the [Apple privacy policy](https://www.apple.com/legal/privacy/). On
  Windows and Linux, choosing **Download** fetches the model from Hugging Face; see
  the [Hugging Face privacy policy](https://huggingface.co/privacy).
  Cleaning up dictated text with AI sends it like any other AI action.
- **Remote images and links:** Rendering a note's HTTPS image or a workspace avatar
  or team logo can contact its host without a separate click. That host receives the
  image request and network information such as the IP address. Following external
  links opens the system browser. The destination's privacy policy applies; no single
  policy covers arbitrary image hosts or links.
- **Updates:** In non-beta packaged v2 builds, choosing **Check for Updates** contacts
  GitHub's release service. Downloading an available update requires confirmation.
  V2 betas and main previews use manual downloads. The
  [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)
  applies to release downloads, update requests, and GitHub interactions.
- **Diagnostics:** Logs, crash dumps, and exported debug archives stay on your
  computer. Inspect an archive before sharing it. The v2 desktop app has no
  analytics integration.
- **Documentation website:** `hackdesk.eastsun.me` loads Google Analytics in the
  browser. This is separate from the desktop app; visiting the website can send
  browsing information to Google. See
  [Google's explanation of partner-site data](https://policies.google.com/technologies/partner-sites).
