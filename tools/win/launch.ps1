param(
    [string]$Scene = "",
    [switch]$AutoExit
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$Name = Split-Path -Leaf $Root
$Exe = Join-Path $Root "$Name.exe"
$Dev = Join-Path $Root "dev"
$ScenesPath = Join-Path $Dev "scenes.json"
$Bookmark = Join-Path $Root "bookmark.play"
$Restart = Join-Path $Root "restart.flag"
$Seek = Join-Path $Root "seek.flag"
$SeekPlay = Join-Path $Root "seek.play"
$Next = Join-Path $Root "next.env"
$Utf8 = [Text.UTF8Encoding]::new($false)
$Keys = @("KEGA_DEV", "KEGA_DEV_PLAY", "KEGA_DEV_AT", "KEGA_DEV_PAUSED", "KEGA_DEV_LANG", "KEGA_LANG", "KEGA_DEV_SCENE", "KEGA_DEV_SCENES", "KEGA_DEV_SCENE_META", "KEGA_DEV_BOOKMARK_OUT", "KEGA_DEV_RESTART_OUT", "KEGA_DEV_SEEK_OUT", "KEGA_DEV_NEXT", "KEGA_DEV_AUTO_EXIT")

function Get-Running {
    return @(Get-Process -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe })
}

function Stop-Running {
    foreach ($p in @(Get-Running)) {
        Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        Wait-Process -Id $p.Id -Timeout 5 -ErrorAction SilentlyContinue
    }
}

function Write-Whole([string]$path, [string]$text) {
    [IO.File]::WriteAllText("$path.tmp", $text, $Utf8)
    Move-Item -Force -LiteralPath "$path.tmp" -Destination $path
}

function Send-ToRunning {
    $running = @(Get-Running)
    if (-not $running.Count) { return $false }
    Write-Whole $Restart $(if ($Scene) { "scene $Scene`n" } else { "blank`n" })
    $until = (Get-Date).AddSeconds(2)
    while ((Test-Path -LiteralPath $Restart) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 50 }
    if (Test-Path -LiteralPath $Restart) { return $false }
    try { $null = (New-Object -ComObject WScript.Shell).AppActivate($running[0].Id) } catch { }
    return $true
}

function Read-Scenes {
    if (-not (Test-Path -LiteralPath $ScenesPath)) { return @() }
    return @(([IO.File]::ReadAllText($ScenesPath, $Utf8) | ConvertFrom-Json).scenes)
}

function Clean([string]$text, [string]$drop, [int]$most) {
    $out = ($text -replace '[|\r\n"]', ' ' -replace $drop, '-').Trim()
    if ($out.Length -gt $most) { return $out.Substring(0, $most) }
    return $out
}

function Save-Bookmark($current) {
    if (-not (Test-Path -LiteralPath $Bookmark)) { return }
    try { $raw = [IO.File]::ReadAllText($Bookmark, $Utf8) } catch { return }
    Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $Bookmark
    if (-not $raw.Trim()) { return }
    $frames = 0
    foreach ($line in ($raw -split "`r?`n")) {
        if ($line -match '^\s*frames\s+(\d+)') { $frames += [int]$Matches[1] }
        elseif ($line -match '^\s*dt\s+\d+') { $frames += 1 }
    }
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $rel = "bookmarks/bm-$stamp-f$frames.play"
    New-Item -ItemType Directory -Force -Path (Join-Path $Dev "bookmarks") | Out-Null
    [IO.File]::WriteAllText((Join-Path $Dev $rel), $raw, $Utf8)
    $from = if ($current) { [string]$current.name } else { "Win" }
    $entry = [ordered]@{ id = "bm-$stamp"; name = "$from f$frames"; note = "Saved on Windows with F9"; source = "bookmark"; recording = $rel; at = $frames; lang = "ja" }
    $all = @(Read-Scenes) + @([pscustomobject]$entry)
    $json = [ordered]@{ version = 1; scenes = $all } | ConvertTo-Json -Depth 6
    [IO.File]::WriteAllText($ScenesPath, $json + "`n", $Utf8)
}

function Read-Signal {
    foreach ($path in @($Seek, $Restart)) {
        if (-not (Test-Path -LiteralPath $path)) { continue }
        try {
            $raw = [IO.File]::ReadAllText($path, $Utf8) -replace "`r`n", "`n"
            Remove-Item -Force -LiteralPath $path
        } catch { return $null }
        $lines = $raw -split "`n"
        if ($lines[0] -match '^seek\s+(\d+)(?:\s+(\d+))?') {
            $from = if ($lines.Length -ge 2 -and $lines[1].Trim() -eq "---") { 2 } else { 1 }
            return @{ kind = "seek"; at = $Matches[1]; paused = $Matches[2] -ne "0"; text = ($lines[$from..($lines.Length - 1)] -join "`n") }
        }
        if ($lines[0] -match '^scene\s+(\S+)') { return @{ kind = "scene"; id = $Matches[1] } }
        if ($lines[0] -match '^(blank|restart)') { return @{ kind = $Matches[1] } }
    }
    return $null
}

function Resolve-Run([string]$wanted, $jump) {
    $scenes = @(Read-Scenes)
    $current = $scenes | Where-Object { $_.id -eq $wanted } | Select-Object -First 1
    $shown = @($scenes | Where-Object { $_.source -ne "bookmark" }) + @($scenes | Where-Object { $_.source -eq "bookmark" } | Select-Object -Last 6)
    $shown = @($shown | Select-Object -First 64)
    $set = [ordered]@{
        KEGA_DEV = "1"
        KEGA_DEV_BOOKMARK_OUT = $Bookmark
        KEGA_DEV_RESTART_OUT = $Restart
        KEGA_DEV_SEEK_OUT = $Seek
        KEGA_DEV_NEXT = $Next
        KEGA_DEV_SCENES = ($shown | ForEach-Object { "$($_.id)=$(Clean $_.name '=' 24)" }) -join "|"
        KEGA_DEV_SCENE_META = ($shown | ForEach-Object { "$($_.at);$(if ($_.source -eq 'bookmark') { 'bookmark' } else { 'preset' });$(Clean $_.note ';' 64)" }) -join "|"
    }
    if ($current) {
        $set.KEGA_DEV_SCENE = [string]$current.id
        $set.KEGA_DEV_LANG = [string]$current.lang
        $set.KEGA_LANG = [string]$current.lang
        $set.KEGA_DEV_PLAY = Join-Path $Dev ([string]$current.recording)
        $set.KEGA_DEV_AT = [string]$current.at
    }
    if ($jump) {
        [IO.File]::WriteAllText($SeekPlay, $jump.text, $Utf8)
        $set.KEGA_DEV_PLAY = $SeekPlay
        $set.KEGA_DEV_AT = [string]$jump.at
        if ($jump.paused) { $set.KEGA_DEV_PAUSED = "1" }
    }
    if ($AutoExit) { $set.KEGA_DEV_AUTO_EXIT = "1" }
    return @{ wanted = $wanted; scene = $current; set = $set }
}

function Resolve-Signal($run, $signal) {
    if ($signal.kind -eq "scene") { return Resolve-Run $signal.id $null }
    if ($signal.kind -eq "blank") { return Resolve-Run "" $null }
    if ($signal.kind -eq "seek") { return Resolve-Run $run.wanted $signal }
    return Resolve-Run $run.wanted $null
}

if (-not $AutoExit -and (Send-ToRunning)) { exit 0 }
Stop-Running
$run = Resolve-Run $Scene $null

while ($true) {
    Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $Bookmark, $Restart, $Seek, $Next
    foreach ($k in $Keys) { [Environment]::SetEnvironmentVariable($k, $run.set[$k], "Process") }

    $game = Start-Process -FilePath $Exe -WorkingDirectory $Root -PassThru
    $null = $game.Handle
    while (-not $game.HasExited) {
        if (-not $AutoExit) {
            Save-Bookmark $run.scene
            $signal = Read-Signal
            if ($signal) {
                $run = Resolve-Signal $run $signal
                Write-Whole $Next ((@($run.set.Keys | ForEach-Object { "$_=$($run.set[$_])" }) -join "`n") + "`n")
            }
        }
        Start-Sleep -Milliseconds 50
    }
    if ($AutoExit) { exit $game.ExitCode }
    Save-Bookmark $run.scene

    $signal = Read-Signal
    if ($signal) { $run = Resolve-Signal $run $signal }
    elseif (-not (Test-Path -LiteralPath $Next)) { break }
}
