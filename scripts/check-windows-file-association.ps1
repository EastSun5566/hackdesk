# Checks the Markdown registration that build/installer.nsh adds to a per-user install: HackDesk is
# offered under Open with for .md and .markdown, starts the installed app, and never becomes the
# extensions' default. With -Removed, checks that the uninstaller took it all away.
param(
    [string] $AppExe,
    [switch] $Removed
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$classes = 'HKCU:\Software\Classes'
$progId = 'HackDesk.Markdown'
$extensions = @('.md', '.markdown')

function Get-Default([string] $Key) {
    if (-not (Test-Path -LiteralPath $Key)) { return $null }
    return (Get-Item -LiteralPath $Key).GetValue('')
}

function Test-OpenWith([string] $Extension) {
    $key = "$classes\$Extension\OpenWithProgids"
    return (Test-Path -LiteralPath $key) -and ((Get-Item -LiteralPath $key).GetValueNames() -contains $progId)
}

if ($Removed) {
    if (Test-Path -LiteralPath "$classes\$progId") { throw "Uninstall left $progId behind." }
    foreach ($extension in $extensions) {
        if (Test-OpenWith $extension) { throw "Uninstall left $progId under $extension OpenWithProgids." }
    }
    Write-Host 'The uninstaller removed the Markdown registration.'
    exit
}

if (-not $AppExe) { throw 'Pass -AppExe, the installed HackDesk.exe.' }
$command = Get-Default "$classes\$progId\shell\open\command"
if ($command -ne "`"$AppExe`" `"%1`"") { throw "Unexpected open command for ${progId}: $command" }
$icon = Get-Default "$classes\$progId\DefaultIcon"
if ($icon -ne "$AppExe,0") { throw "Unexpected icon for ${progId}: $icon" }
foreach ($extension in $extensions) {
    if (-not (Test-OpenWith $extension)) { throw "$progId is not under $extension OpenWithProgids." }
    $default = Get-Default "$classes\$extension"
    if ($default -eq $progId) { throw "The installer made $progId the default for $extension." }
}
Write-Host 'Markdown files offer HackDesk under Open with, and their default app is unchanged.'
