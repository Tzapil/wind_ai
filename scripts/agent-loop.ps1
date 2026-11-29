<#
.SYNOPSIS
  Runs the developer agent (OpenAI Codex CLI) task by task, each task in a fresh session
  (clean context), until the milestone is done, the agent needs the author,
  or the session limit is reached.

.DESCRIPTION
  After every session the script reads the state line in docs/development/progress.md
  ("**<label>:** continue | milestone-done | needs-author"):
    continue        -> start the next session
    milestone-done  -> stop after the milestone; a new invocation resumes the next one
    needs-author    -> stop: see the "waiting for the author" section in docs/development/progress.md
  By default, Codex opens interactively and asks for approval when a command needs
  access to protected paths such as .git. Exit Codex after the task finishes so
  the script can read the new state and start the next session.

  Starting the script again after milestone-done counts as the author's decision
  to proceed. The script checks that the milestone report exists, updates the
  current milestone and state, then starts the first unfinished task.

  Use -AutoReview for unattended runs. Codex then reviews approval requests
  automatically and saves each final message to .agent-logs/ (ignored by git).

  Requires: Codex CLI logged in. In interactive mode, approve Git and network
  commands when prompted. Automatic review may reject a request and stop work.

.EXAMPLE
  .\scripts\agent-loop.ps1
  .\scripts\agent-loop.ps1 -MaxSessions 3
  .\scripts\agent-loop.ps1 -MaxSessions 3 -AutoReview
#>
param(
  [int]$MaxSessions = 20,
  [switch]$AutoReview
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$progressFile = Join-Path $repoRoot 'docs\development\progress.md'
$logDir = Join-Path $repoRoot '.agent-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# English on purpose: Windows PowerShell 5.1 may garble non-ASCII command-line arguments.
# AGENTS.md tells the agent to talk to the author in Russian.
$prompt = 'Read AGENTS.md and docs/development/progress.md. Do exactly one task (the next unblocked one in docs/development/progress.md) following the task cycle in AGENTS.md and the development specification. Then update docs/development/progress.md and finish. Reply to the author in Russian.'

function Get-AgentState {
  $line = Select-String -Path $progressFile -Pattern '^\*\*.+:\*\*\s*`?(continue|milestone-done|needs-author)`?' | Select-Object -First 1
  if (-not $line) { return 'unknown' }
  return $line.Matches[0].Groups[1].Value
}

function Get-CodexCommand {
  # The installer updates the saved PATH, but a terminal opened by an older
  # VS Code/Windows Terminal process can still inherit the previous PATH.
  if ($env:LOCALAPPDATA) {
    $installedCli = Join-Path $env:LOCALAPPDATA 'Programs\OpenAI\Codex\bin\codex.exe'
    if (Test-Path -LiteralPath $installedCli -PathType Leaf) { return $installedCli }
  }

  $command = Get-Command codex -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }

  foreach ($scope in @('Machine', 'User')) {
    $savedPath = [Environment]::GetEnvironmentVariable('Path', $scope)
    if ($savedPath) { $env:Path += ";$savedPath" }
  }
  $command = Get-Command codex -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }

  throw 'Codex CLI was not found. Install it, then run codex --version in a new terminal.'
}

function Resume-CompletedMilestone {
  $progressText = [System.IO.File]::ReadAllText($progressFile, [System.Text.Encoding]::UTF8)
  $milestonePattern = '(?m)^(\*\*[^:\r\n]+:\*\*\s*)(M\d+)[^\r\n]*$'
  $currentMatch = [regex]::Match($progressText, $milestonePattern)
  $nextMatch = [regex]::Match($progressText, '(?m)^\|\s*(M\d+)\s*\|\s*(A-\d+)\.[^|\r\n]*\|\s*(?:todo|in progress)\s*\|')

  if (-not $currentMatch.Success) { throw 'Current milestone was not found in docs/development/progress.md.' }
  if (-not $nextMatch.Success) {
    Write-Host 'No unfinished task remains; keeping milestone-done.' -ForegroundColor Yellow
    return $false
  }

  $currentMilestone = $currentMatch.Groups[2].Value
  $nextMilestone = $nextMatch.Groups[1].Value
  $nextTask = $nextMatch.Groups[2].Value
  if ([int]$nextMilestone.Substring(1) -le [int]$currentMilestone.Substring(1)) {
    throw "The next unfinished task $nextTask is not in a later milestone. Check docs/development/progress.md."
  }

  $reportFile = Join-Path $repoRoot "docs\reports\$currentMilestone.md"
  if (-not (Test-Path -LiteralPath $reportFile -PathType Leaf)) {
    throw "Report $reportFile is missing; keeping milestone-done."
  }

  $milestoneRegex = [regex]::new($milestonePattern)
  $stateRegex = [regex]::new('(?m)^(\*\*[^:\r\n]+:\*\*\s*)`milestone-done`[ \t]*$')
  $updatedText = $milestoneRegex.Replace($progressText, '${1}' + $nextMilestone, 1)
  $updatedText = $stateRegex.Replace($updatedText, '${1}`continue`', 1)
  if ($updatedText -eq $progressText -or
      -not [regex]::IsMatch($updatedText, '(?m)^\*\*[^:\r\n]+:\*\*\s*`continue`[ \t]*$')) {
    throw 'Could not update the milestone state in docs/development/progress.md.'
  }

  [System.IO.File]::WriteAllText($progressFile, $updatedText, [System.Text.UTF8Encoding]::new($false))
  Write-Host "Resuming $nextMilestone at $nextTask after $currentMilestone report." -ForegroundColor Cyan
  return $true
}

$state = Get-AgentState
if ($state -eq 'milestone-done') {
  if (-not (Resume-CompletedMilestone)) { exit 0 }
  $state = Get-AgentState
  $prompt += ' The author resumed the loop after the previous milestone. Update the current milestone title and clear its report-review item from Waiting for Author, then continue the next task.'
}
if ($state -ne 'continue') {
  Write-Host "State in docs/development/progress.md is '$state', not 'continue'." -ForegroundColor Yellow
  Write-Host "Read the latest report in docs/reports/ or the questions in docs/development/progress.md, then set the state to 'continue'." -ForegroundColor Yellow
  exit 0
}

$codexCommand = Get-CodexCommand

for ($i = 1; $i -le $MaxSessions; $i++) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  Write-Host ""
  Write-Host "=== Session $i of $MaxSessions ($stamp) ===" -ForegroundColor Cyan

  if ($AutoReview) {
    $lastMessage = Join-Path $logDir "$stamp-last-message.md"
    & $codexCommand exec --approve-for-me -o $lastMessage $prompt
  } else {
    & $codexCommand --sandbox workspace-write --ask-for-approval on-request $prompt
  }

  if ($LASTEXITCODE -ne 0) {
    Write-Warning "The agent exited with code $LASTEXITCODE. Stopping."
    exit $LASTEXITCODE
  }

  $state = Get-AgentState
  Write-Host "State after session: $state" -ForegroundColor Cyan

  if ($state -ne 'continue') {
    Write-Host ""
    Write-Host "Stopped: $state" -ForegroundColor Green
    if ($AutoReview -and (Test-Path $lastMessage)) {
      Get-Content -Path $lastMessage -Encoding UTF8
    }
    exit 0
  }
}

Write-Host "Reached the limit of $MaxSessions sessions. Run the script again to continue." -ForegroundColor Yellow
