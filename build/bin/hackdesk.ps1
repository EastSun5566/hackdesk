# The hackdesk command on Windows: opens folders and Markdown files in HackDesk, and lets people
# and coding agents use HackDesk's agent bridge. hackdesk.cmd runs it; it works in Windows
# PowerShell 5.1 and PowerShell 7. The POSIX build/bin/hackdesk script does the same on macOS and
# Linux; keep the two in step.

$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
[System.Net.ServicePointManager]::Expect100Continue = $false

# Standard input and output are read and written as UTF-8 bytes, whatever the console's code page.
function Write-Out([string]$Text) {
  $bytes = $Utf8.GetBytes($Text)
  $stream = [Console]::OpenStandardOutput()
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
}

function Write-Line([string]$Text) {
  Write-Out ($Text + "`n")
}

function Read-StandardInput {
  $buffer = New-Object System.IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($buffer)
  $bytes = $buffer.ToArray()
  # Skip a byte order mark, as ReadAllText does for files.
  $offset = if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { 3 } else { 0 }
  $Utf8.GetString($bytes, $offset, $bytes.Length - $offset)
}

$Usage = @'
Usage:
  hackdesk [<path>]       Open a folder as a vault, or a Markdown file, in HackDesk
  hackdesk open <path>    The same, for a path named like a command below
  hackdesk --safe-mode    Start HackDesk without your plugins, if it is not open yet

Agent commands (HackDesk open, with Settings > AI > Agent access on):
  hackdesk status                       HackDesk's version and agent API version (JSON)
  hackdesk workspaces                   The workspaces you can read (JSON)
  hackdesk search [--workspace <id>] [--limit <n>] <text>
                                        Search one workspace, the active one by default (JSON)
  hackdesk read [--workspace <id>] [--json] <note id>
                                        Print a note's Markdown
  hackdesk editor [--content]           The open tabs (JSON), or the active tab's text
  hackdesk draft [<file>]               Open a new, unsaved draft with the file's text
                                        (or standard input)
  hackdesk propose --base <file> [--tab <id>] [--no-wait] [<file>]
                                        Propose the file's text (or standard input) for the
                                        active tab, or the tab given. <base> holds the text you
                                        changed. Waits until the user accepts or discards it,
                                        then prints accepted, discarded or expired.
  hackdesk proposal <id>                What became of a proposal made with --no-wait:
                                        pending, accepted, discarded or expired

Commands your plugins have (HackDesk open, as above):
  hackdesk commands                     The commands and what each takes (JSON)
  hackdesk run <command id> [--<argument> <value>]...
                                        Run one and print what it gives. It may wait for the
                                        user, who sees what it asks in HackDesk.

Commands about your plugins, which are in ~/.hackdesk/plugins (HackDesk open, as above):
  hackdesk plugin list                  The plugins and what is wrong with them (JSON)
  hackdesk plugin new <id>              Make a small plugin to start from; <id> is like me.daily
                                        --with main makes one that works without a window.
  hackdesk plugin check <id>            Find errors, without running the plugin
  hackdesk plugin apply <id>            Check the plugin, then run it as its files are now. The
                                        first time, and when it says it uses more than before,
                                        this waits until the user allows it in HackDesk.
  hackdesk plugin logs <id>             What the plugin wrote to its console, and its errors
  hackdesk plugin rollback <id>         Go back to the version from before the last change
  hackdesk plugin on|off <id>           Turn a plugin on or off
  hackdesk plugin remove <id>           Move a plugin to the Trash
  hackdesk plugin docs                  Print the guide to writing plugins (Markdown)
'@

function Fail([string]$Message) {
  $bytes = $Utf8.GetBytes("hackdesk: $Message`n")
  $stream = [Console]::OpenStandardError()
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
  exit 1
}

function Get-FullPath([string]$Path) {
  [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PWD.ProviderPath, $Path))
}

function Read-Text([string]$Source) {
  if ($Source -eq '-') { return Read-StandardInput }
  $full = Get-FullPath $Source
  if (-not [System.IO.File]::Exists($full)) { Fail "can't read $Source" }
  [System.IO.File]::ReadAllText($full, $Utf8)
}

function Need-Value([object[]]$Rest, [int]$Index) {
  if ($Index + 1 -ge $Rest.Count) { Fail "$($Rest[$Index]) needs a value." }
  [string]$Rest[$Index + 1]
}

# --- The agent bridge -------------------------------------------------------------------------

$script:Base = $null
$script:Token = $null

function Initialize-Bridge {
  $file = Join-Path $env:USERPROFILE '.hackdesk\agent-bridge.json'
  if (-not [System.IO.File]::Exists($file)) {
    Fail 'HackDesk is not open, or agent access is off. Open HackDesk and turn on Settings > AI > Agent access.'
  }
  try {
    $credentials = [System.IO.File]::ReadAllText($file, $Utf8) | ConvertFrom-Json
  } catch {
    Fail "$file is not what HackDesk writes. Turn agent access off and on again in HackDesk."
  }
  if (-not ($credentials.port -as [int]) -or -not $credentials.token) {
    Fail "$file is not what HackDesk writes. Turn agent access off and on again in HackDesk."
  }
  $script:Base = "http://127.0.0.1:$([int]$credentials.port)"
  $script:Token = [string]$credentials.token
}

# Sends one request and returns the answer's body. An error answer prints HackDesk's message and exits.
function Invoke-Bridge([string]$Path, [string]$Method = 'GET', $Body = $null) {
  $request = [System.Net.HttpWebRequest]::Create("$script:Base$Path")
  $request.Method = $Method
  $request.Proxy = $null
  # An answer can wait for the user, as in hackdesk plugin apply.
  $request.Timeout = [System.Threading.Timeout]::Infinite
  $request.ReadWriteTimeout = [System.Threading.Timeout]::Infinite
  $request.Headers['Authorization'] = "Bearer $script:Token"
  try {
    if ($null -ne $Body) {
      $bytes = $Utf8.GetBytes([string]$Body)
      $request.ContentType = 'application/json; charset=utf-8'
      $request.ContentLength = $bytes.Length
      $stream = $request.GetRequestStream()
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Close()
    }
    $response = $request.GetResponse()
  } catch [System.Net.WebException] {
    $response = $_.Exception.Response
    if ($null -eq $response) { Fail 'HackDesk is not answering. Open HackDesk and check Settings > AI > Agent access.' }
  }
  $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), $Utf8)
  $text = $reader.ReadToEnd()
  $reader.Close()
  $status = [int]$response.StatusCode
  $response.Close()
  if ($status -ge 400) {
    $message = $null
    try { $message = ($text | ConvertFrom-Json).error.message } catch { }
    if (-not $message) { $message = "HackDesk answered $status." }
    Fail $message
  }
  $text
}

function Get-Query([System.Collections.IDictionary]$Values) {
  $pairs = foreach ($key in $Values.Keys) {
    if ($null -ne $Values[$key] -and $Values[$key] -ne '') {
      "$key=$([System.Uri]::EscapeDataString([string]$Values[$key]))"
    }
  }
  '?' + ($pairs -join '&')
}

function Get-ActiveWorkspace {
  $workspaces = (Invoke-Bridge '/v1/workspaces' | ConvertFrom-Json).workspaces
  $active = @($workspaces | Where-Object { $_.active }) | Select-Object -First 1
  if (-not $active) { Fail 'no workspace is open in HackDesk. Pass --workspace; hackdesk workspaces lists them.' }
  $active.id
}

function Invoke-Search([object[]]$Rest) {
  $workspace = $null; $limit = $null; $words = @()
  for ($i = 0; $i -lt $Rest.Count; $i++) {
    switch -exact ([string]$Rest[$i]) {
      '--workspace' { $workspace = Need-Value $Rest $i; $i++ }
      '--limit' { $limit = Need-Value $Rest $i; $i++ }
      default {
        if (([string]$Rest[$i]).StartsWith('-')) { Fail "search: unknown option $($Rest[$i])" }
        $words += [string]$Rest[$i]
      }
    }
  }
  if ($words.Count -eq 0) { Fail 'search: what should HackDesk look for?' }
  Initialize-Bridge
  if (-not $workspace) { $workspace = Get-ActiveWorkspace }
  $query = [ordered]@{ q = ($words -join ' '); workspace = $workspace; limit = $limit }
  Write-Line((Invoke-Bridge "/v1/search$(Get-Query $query)"))
}

function Invoke-Read([object[]]$Rest) {
  $workspace = $null; $json = $false; $note = $null
  for ($i = 0; $i -lt $Rest.Count; $i++) {
    switch -exact ([string]$Rest[$i]) {
      '--workspace' { $workspace = Need-Value $Rest $i; $i++ }
      '--json' { $json = $true }
      default {
        if (([string]$Rest[$i]).StartsWith('-')) { Fail "read: unknown option $($Rest[$i])" }
        if ($note) { Fail 'read: one note id at a time.' }
        $note = [string]$Rest[$i]
      }
    }
  }
  if (-not $note) { Fail 'read: give a note id from hackdesk search.' }
  Initialize-Bridge
  if (-not $workspace) { $workspace = Get-ActiveWorkspace }
  $answer = Invoke-Bridge "/v1/notes/$([System.Uri]::EscapeDataString($note))$(Get-Query ([ordered]@{ workspace = $workspace }))"
  if ($json) { Write-Line($answer) }
  else { Write-Out(($answer | ConvertFrom-Json).note.content) }
}

function Invoke-Editor([object[]]$Rest) {
  if ($Rest.Count -gt 0 -and $Rest[0] -ne '--content') { Fail "editor: unknown option $($Rest[0])" }
  Initialize-Bridge
  $answer = Invoke-Bridge '/v1/editor'
  if ($Rest.Count -eq 0) { Write-Line($answer); return }
  $active = ($answer | ConvertFrom-Json).activeTab
  if (-not $active) { Fail 'no note is open in HackDesk.' }
  Write-Out($active.content)
}

function Invoke-Draft([object[]]$Rest) {
  if ($Rest.Count -gt 1) { Fail 'draft: one file at a time.' }
  $source = if ($Rest.Count -eq 1) { [string]$Rest[0] } else { '-' }
  # Checked before reading, so a closed HackDesk is reported instead of waiting for input.
  Initialize-Bridge
  $content = Read-Text $source
  $null = Invoke-Bridge '/v1/drafts' 'POST' (@{ content = $content } | ConvertTo-Json -Compress)
  Write-Line('HackDesk opened a new draft.')
}

function Invoke-Propose([object[]]$Rest) {
  $base = $null; $tab = $null; $wait = $true; $source = $null
  for ($i = 0; $i -lt $Rest.Count; $i++) {
    switch -exact ([string]$Rest[$i]) {
      '--base' { $base = Need-Value $Rest $i; $i++ }
      '--tab' { $tab = Need-Value $Rest $i; $i++ }
      '--no-wait' { $wait = $false }
      default {
        $value = [string]$Rest[$i]
        if ($value.StartsWith('-') -and $value -ne '-') { Fail "propose: unknown option $value" }
        if ($source) { Fail 'propose: one file at a time.' }
        $source = $value
      }
    }
  }
  if (-not $source) { $source = '-' }
  if (-not $base) { Fail 'propose: --base <file> must hold the text you changed, as hackdesk editor --content printed it.' }
  if ($base -eq '-' -and $source -eq '-') { Fail "propose: the base and the new text can't both come from standard input." }
  Initialize-Bridge
  $baseContent = Read-Text $base
  $content = Read-Text $source
  if (-not $tab) {
    $active = @((Invoke-Bridge '/v1/editor' | ConvertFrom-Json).tabs | Where-Object { $_.active }) | Select-Object -First 1
    if (-not $active) { Fail 'no tab is open in HackDesk.' }
    $tab = $active.tabId
  }
  $body = [ordered]@{ tabId = $tab; baseContent = $baseContent; content = $content } | ConvertTo-Json -Compress
  $id = (Invoke-Bridge '/v1/proposals' 'POST' $body | ConvertFrom-Json).proposalId
  if (-not $wait) { Write-Line($id); return }
  [Console]::Error.WriteLine('Waiting for you to accept or discard the change in HackDesk...')
  do {
    $status = Get-ProposalStatus $id
    if ($status -eq 'pending') { Start-Sleep -Seconds 1 }
  } while ($status -eq 'pending')
  Write-Line($status)
}

function Get-ProposalStatus([string]$Id) {
  (Invoke-Bridge "/v1/proposals/$([System.Uri]::EscapeDataString($Id))" | ConvertFrom-Json).status
}

function Invoke-Run([object[]]$Rest) {
  if ($Rest.Count -eq 0 -or -not $Rest[0]) { Fail "run: give a command's id from hackdesk commands." }
  $values = @{}
  for ($i = 1; $i -lt $Rest.Count; $i += 2) {
    $name = [string]$Rest[$i]
    if (-not $name.StartsWith('--') -or $name.Length -eq 2) { Fail 'run: give each argument as --<argument> <value>.' }
    $values[$name.Substring(2)] = Need-Value $Rest $i
  }
  Initialize-Bridge
  $body = @{ args = $values } | ConvertTo-Json -Compress
  $result = (Invoke-Bridge "/v1/commands/$([System.Uri]::EscapeDataString([string]$Rest[0]))" 'POST' $body | ConvertFrom-Json).result
  if ($result) { Write-Line($result) }
}

function Invoke-Plugin([object[]]$Rest) {
  $action = if ($Rest.Count -gt 0) { [string]$Rest[0] } else { '' }
  if ($action -eq '') { Fail 'plugin: list, new, check, apply, logs, rollback, on, off, remove or docs? Run hackdesk --help.' }
  if ($action -cin 'list', 'docs') {
    if ($Rest.Count -ne 1) { Fail "plugin ${action}: nothing goes after it." }
  } elseif ($action -ceq 'new') {
    $withMain = $Rest.Count -eq 4 -and $Rest[2] -ceq '--with' -and $Rest[3] -ceq 'main'
    if (-not $Rest[1] -or -not ($withMain -or $Rest.Count -eq 2)) { Fail "plugin new: give the plugin's id, like me.daily, and --with main if you want." }
  } elseif ($action -cin 'check', 'apply', 'logs', 'rollback', 'on', 'off', 'remove') {
    if ($Rest.Count -ne 2 -or -not $Rest[1]) { Fail "plugin ${action}: give the plugin's id, like me.daily." }
  } else { Fail "plugin: unknown command $action. Run hackdesk --help." }
  Initialize-Bridge
  if ($action -eq 'list') { Write-Line((Invoke-Bridge '/v1/plugins')); return }
  if ($action -eq 'docs') { Write-Out((Invoke-Bridge '/v1/plugin-guide' | ConvertFrom-Json).content); return }
  $id = [string]$Rest[1]
  $answer = if ($action -eq 'new') {
    $body = [ordered]@{ id = $id }
    if ($withMain) { $body.with = 'main' }
    Invoke-Bridge '/v1/plugins' 'POST' ($body | ConvertTo-Json -Compress)
  }
  elseif ($action -eq 'logs') { Invoke-Bridge "/v1/plugins/$([System.Uri]::EscapeDataString($id))/logs" }
  else { Invoke-Bridge "/v1/plugins/$([System.Uri]::EscapeDataString($id))/$action" 'POST' '' }
  Write-Line(($answer | ConvertFrom-Json).message)
}

# --- Opening paths ----------------------------------------------------------------------------

function Open-Path([object[]]$Rest) {
  if ($Rest.Count -gt 1) { Fail 'open one folder or file at a time.' }
  $full = $null
  if ($Rest.Count -eq 1) {
    $full = Get-FullPath ([string]$Rest[0])
    if (-not (Test-Path -LiteralPath $full)) { Fail "no such file or folder: $($Rest[0])" }
    if (-not [System.IO.Directory]::Exists($full) -and [System.IO.Path]::GetExtension($full) -ne '.md') {
      Fail 'HackDesk opens folders and Markdown (.md) files.'
    }
  }
  if ($null -eq $full) { Start-App; return }
  # Quoted for the Windows command line: backslashes before the closing quote are doubled.
  Start-App ('"' + ($full -replace '(\\+)$', '$1$1') + '"')
}

function Start-App([string]$Argument) {
  # This file is <install folder>\resources\bin\hackdesk.ps1. HACKDESK_APP overrides the app, for tests.
  $app = if ($env:HACKDESK_APP) { $env:HACKDESK_APP } else { [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\HackDesk.exe')) }
  if (-not [System.IO.File]::Exists($app)) { Fail "can't find HackDesk at $app. Reinstall HackDesk." }
  if ($Argument) { Start-Process -FilePath $app -ArgumentList $Argument }
  else { Start-Process -FilePath $app }
}

$command = if ($args.Count -gt 0) { [string]$args[0] } else { '' }
# @(...) keeps a single argument an array; indexing a lone string would give its first character.
$rest = @($args | Select-Object -Skip 1)
switch -exact ($command) {
  { $_ -in '-h', '--help', 'help' } { Write-Line $Usage; exit 0 }
  '--safe-mode' { if ($rest.Count -gt 0) { Fail '--safe-mode goes alone.' }; Start-App '--safe-mode'; exit 0 }
  'open' { if ($rest.Count -ne 1) { Fail 'open: give one folder or Markdown file.' }; Open-Path $rest; exit 0 }
  'status' { Initialize-Bridge; Write-Line((Invoke-Bridge '/v1/status')); exit 0 }
  'workspaces' { Initialize-Bridge; Write-Line((Invoke-Bridge '/v1/workspaces')); exit 0 }
  'search' { Invoke-Search $rest; exit 0 }
  'read' { Invoke-Read $rest; exit 0 }
  'editor' { Invoke-Editor $rest; exit 0 }
  'draft' { Invoke-Draft $rest; exit 0 }
  'commands' { if ($rest.Count -gt 0) { Fail 'commands: nothing goes after it.' }; Initialize-Bridge; Write-Line((Invoke-Bridge '/v1/commands')); exit 0 }
  'run' { Invoke-Run $rest; exit 0 }
  'plugin' { Invoke-Plugin $rest; exit 0 }
  'propose' { Invoke-Propose $rest; exit 0 }
  'proposal' {
    if ($rest.Count -ne 1) { Fail 'proposal: give the id hackdesk propose --no-wait printed.' }
    Initialize-Bridge
    Write-Line((Get-ProposalStatus ([string]$rest[0])))
    exit 0
  }
  '' { Open-Path @(); exit 0 }
  default {
    if ($command.StartsWith('-')) { Fail "unknown option $command. Run hackdesk --help." }
    Open-Path $args
    exit 0
  }
}
