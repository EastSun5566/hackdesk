# The hackdesk command on Windows: opens folders and Markdown files in HackDesk, and passes everything
# else on to HackDesk, which reads the arguments and answers. hackdesk.cmd runs it; it works in Windows
# PowerShell 5.1 and PowerShell 7. The POSIX build/bin/hackdesk script does the same on macOS and
# Linux; keep the two in step.

$ErrorActionPreference = 'Stop'
$Utf8 = New-Object System.Text.UTF8Encoding $false
[System.Net.ServicePointManager]::Expect100Continue = $false

$Usage = @'
Usage:
  hackdesk [<path>]       Open a folder as a vault, or a Markdown file, in HackDesk
  hackdesk open <path>    The same, for a path named like a command
  hackdesk --safe-mode    Start HackDesk without your plugins, if it is not open yet
  hackdesk help           What you and coding agents can do in HackDesk from here, while it is
                          open and Settings > AI > Agent access is on
'@

# Written as UTF-8 bytes, whatever the console's code page.
function Write-Bytes([System.IO.Stream]$Stream, [byte[]]$Bytes) {
  $Stream.Write($Bytes, 0, $Bytes.Length)
  $Stream.Flush()
}

# What an agent's hook runs with each message. An agent shows what goes wrong in one every time, so this doesn't.
$IsHook = $args.Count -gt 0 -and [string]$args[0] -ceq '--hook'

function Fail([string]$Message) {
  if ($IsHook) { exit 0 }
  Write-Bytes ([Console]::OpenStandardError()) $Utf8.GetBytes("hackdesk: $Message`n")
  exit 1
}

function Get-FullPath([string]$Path) {
  [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PWD.ProviderPath, $Path))
}

# --- Running commands in HackDesk --------------------------------------------------------------

$Credentials = Join-Path $env:USERPROFILE '.hackdesk\agent-bridge.json'
$script:Address = $null
$script:Token = $null

function Initialize-Bridge {
  if (-not [System.IO.File]::Exists($Credentials)) {
    Fail 'HackDesk is not open, or agent access is off. Open HackDesk and turn on Settings > AI > Agent access.'
  }
  try {
    $found = [System.IO.File]::ReadAllText($Credentials, $Utf8) | ConvertFrom-Json
  } catch {
    Fail "$Credentials is not what HackDesk writes. Turn agent access off and on again in HackDesk."
  }
  if (-not ($found.port -as [int]) -or -not $found.token) {
    Fail "$Credentials is not what HackDesk writes. Turn agent access off and on again in HackDesk."
  }
  $script:Address = "http://127.0.0.1:$([int]$found.port)/run"
  $script:Token = [string]$found.token
}

# Prints what comes as it comes, until HackDesk closes.
function Write-Following([System.IO.Stream]$Stream) {
  $output = [Console]::OpenStandardOutput()
  $buffer = New-Object byte[] 65536
  try {
    while (($count = $Stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
      $output.Write($buffer, 0, $count)
      $output.Flush()
    }
  } catch { }
  Fail 'HackDesk has closed, or agent access is off now.'
}

# Sends the arguments, and standard input when $Stdin has it, as fields of a form, which keeps each character as it is.
function Send-Command([object[]]$Arguments, [byte[]]$Stdin = $null) {
  $boundary = "hackdesk-$([guid]::NewGuid().ToString('N'))"
  $form = New-Object System.IO.MemoryStream
  foreach ($argument in $Arguments) {
    Write-Bytes $form $Utf8.GetBytes("--$boundary`r`nContent-Disposition: form-data; name=`"arg`"`r`n`r`n$argument`r`n")
  }
  if ($null -ne $Stdin) {
    Write-Bytes $form $Utf8.GetBytes("--$boundary`r`nContent-Disposition: form-data; name=`"stdin`"`r`n`r`n")
    Write-Bytes $form $Stdin
    Write-Bytes $form $Utf8.GetBytes("`r`n")
  }
  Write-Bytes $form $Utf8.GetBytes("--$boundary--`r`n")

  $request = [System.Net.HttpWebRequest]::Create($script:Address)
  $request.Method = 'POST'
  $request.Proxy = $null
  # An answer can wait for the user, as in hackdesk plugin apply.
  $wait = if ($IsHook) { 5000 } else { [System.Threading.Timeout]::Infinite }
  $request.Timeout = $wait
  $request.ReadWriteTimeout = $wait
  $request.Headers['Authorization'] = "Bearer $script:Token"
  $request.Headers['Hackdesk-Follow'] = '1'
  $request.ContentType = "multipart/form-data; boundary=$boundary"
  $request.ContentLength = $form.Length
  $body = New-Object System.IO.MemoryStream
  try {
    $stream = $request.GetRequestStream()
    $form.WriteTo($stream)
    $stream.Close()
    try { $response = $request.GetResponse() }
    catch [System.Net.WebException] {
      # A refusal is an answer, too.
      $response = $_.Exception.Response
      if ($null -eq $response) { throw }
    }
    if ($response.Headers['Hackdesk-Follow']) { Write-Following $response.GetResponseStream() }
    $response.GetResponseStream().CopyTo($body)
    # Windows PowerShell takes an answer that broke off for a whole one.
    if ($response.ContentLength -gt $body.Length) { throw 'The answer broke off.' }
  } catch {
    Fail 'HackDesk is not answering. Open HackDesk and check Settings > AI > Agent access.'
  }
  $exit = $response.Headers['Hackdesk-Exit']
  $answer = @{
    Exit = if ($exit) { [int]$exit } else { 1 }
    NeedsStdin = [bool]$response.Headers['Hackdesk-Stdin']
    Body = $body.ToArray()
  }
  $response.Close()
  $answer
}

function Invoke-HackDesk([object[]]$Arguments) {
  Initialize-Bridge
  $answer = Send-Command $Arguments
  if ($answer.NeedsStdin) {
    $buffer = New-Object System.IO.MemoryStream
    [Console]::OpenStandardInput().CopyTo($buffer)
    $answer = Send-Command $Arguments $buffer.ToArray()
  }
  if ($IsHook -and $answer.Exit -ne 0) { exit 0 }
  if ($answer.Exit -eq 0) { Write-Bytes ([Console]::OpenStandardOutput()) $answer.Body }
  else {
    $errors = [Console]::OpenStandardError()
    Write-Bytes $errors $Utf8.GetBytes('hackdesk: ')
    Write-Bytes $errors $answer.Body
  }
  exit $answer.Exit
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

function Test-LooksLikePath([string]$Text) {
  (Test-Path -LiteralPath (Get-FullPath $Text)) -or $Text -match '[\\/]' -or $Text -match '\.md$'
}

# HackDesk's commands, some for later and some gone, which it says itself. A path with such a name needs open.
$Commands = 'state', 'list', 'search', 'read', 'commands', 'run', 'plugin', 'edit', 'write', 'new', 'answer', 'watch',
  'status', 'workspaces', 'editor', 'draft', 'propose', 'proposal'

$command = if ($args.Count -gt 0) { [string]$args[0] } else { '' }
# @(...) keeps a single argument an array; indexing a lone string would give its first character.
$rest = @($args | Select-Object -Skip 1)
$hasAccess = [System.IO.File]::Exists($Credentials)
if ($command -eq '') { Open-Path @() }
elseif ($command -cin '-h', '--help' -or ($command -ceq 'help' -and -not $hasAccess)) {
  Write-Bytes ([Console]::OpenStandardOutput()) $Utf8.GetBytes($Usage + "`n")
}
elseif ($command -ceq '--safe-mode') {
  if ($rest.Count -gt 0) { Fail '--safe-mode goes alone.' }
  Start-App '--safe-mode'
}
elseif ($command -ceq 'open') {
  if ($rest.Count -ne 1) { Fail 'open: give one folder or Markdown file.' }
  Open-Path $rest
}
elseif ($command -ceq 'help' -or $command -cin $Commands) { Invoke-HackDesk $args }
elseif ($IsHook) { Invoke-HackDesk $args }
elseif ($command.StartsWith('-')) { Fail "unknown option $command. Run hackdesk --help." }
# Else a new command, or a mistake in the name of one or of a folder.
elseif (-not $hasAccess -or (Test-LooksLikePath $command)) { Open-Path $args }
else { Invoke-HackDesk $args }
exit 0
