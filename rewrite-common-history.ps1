# .SYNOPSIS
# Folds one branch-tip change into the shared base, replays descendant history,
# and updates main, chat-complete, and f1_chua_co_chat with an atomic leased push.
#
# .EXAMPLE
# .\rewrite-common-history.ps1 -WhatIf
# .\rewrite-common-history.ps1 -BaseCommit <base-sha> -ChangeCommit <change-sha>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
    [string] $BaseCommit = '80aaa9a',
    [string] $ChangeCommit = '52dc465',
    [string] $MainBranch = 'main',
    [string] $ChatBranch = 'chat-complete',
    [string] $NoChatBranch = 'f1_chua_co_chat',
    [string] $Remote = 'origin'
)

$ErrorActionPreference = 'Stop'

function Invoke-Git {
    param([Parameter(Mandatory)][string[]] $Arguments)

    $output = & git @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "git $($Arguments -join ' ') failed:`n$($output -join "`n")"
    }

    return ($output -join "`n").Trim()
}

function Test-Ancestor {
    param([string] $Ancestor, [string] $Descendant)

    & git merge-base --is-ancestor $Ancestor $Descendant 2>$null
    return $LASTEXITCODE -eq 0
}

function Get-BranchFile {
    param([string] $Branch, [string] $Path)

    return Invoke-Git @('show', "${Branch}:$Path")
}

$repoRoot = Invoke-Git @('rev-parse', '--show-toplevel')
Set-Location -LiteralPath $repoRoot

$lessonPath = 'LearningBff/Pages/Learning/Subject.cshtml'
$noChatTip = Invoke-Git @('rev-parse', '--verify', "refs/heads/$NoChatBranch^{commit}")
$mainPage = Get-BranchFile $MainBranch $lessonPath
$noChatPage = Get-BranchFile $NoChatBranch $lessonPath

# Make reruns harmless after the rewrite has already been applied.
if ((Test-Ancestor $NoChatBranch $MainBranch) -and
    $noChatPage.Contains('lesson-completion-hidden') -and
    -not $noChatPage.Contains('btnSubjectChat') -and
    $mainPage.Contains('lesson-completion-hidden') -and
    $mainPage.Contains('btnSubjectChat')) {
    Write-Host "History already has the shared lesson button before the chat changes. No rewrite needed."
    return
}

$base = Invoke-Git @('rev-parse', '--verify', "$BaseCommit^{commit}")
$change = Invoke-Git @('rev-parse', '--verify', "$ChangeCommit^{commit}")
$changeParent = Invoke-Git @('rev-parse', '--verify', "$change^")
if ($changeParent -ne $base) {
    throw "ChangeCommit must be a single commit directly after BaseCommit. Got parent $changeParent, expected $base."
}
if ($noChatTip -ne $change) {
    throw "NoChatBranch must point to ChangeCommit before the rewrite. Current $NoChatBranch is $noChatTip; ChangeCommit is $change."
}
if (-not (Test-Ancestor $base $MainBranch)) {
    throw "BaseCommit is not an ancestor of $MainBranch."
}
if (-not (Test-Ancestor $base $ChatBranch)) {
    throw "BaseCommit is not an ancestor of $ChatBranch."
}
if ($noChatPage.Contains('btnSubjectChat')) {
    throw "$NoChatBranch already contains the subject chat UI; refusing to move it into shared history."
}

$status = Invoke-Git @('status', '--porcelain')
if (-not [string]::IsNullOrWhiteSpace($status)) {
    throw "Working tree must be clean before rewriting history:`n$status"
}

$currentBranch = Invoke-Git @('branch', '--show-current')
if ([string]::IsNullOrWhiteSpace($currentBranch)) {
    throw 'Start from a named branch; detached HEAD is not supported.'
}

if (-not $PSCmdlet.ShouldProcess(
        "$Remote/$MainBranch, $Remote/$ChatBranch, and $Remote/$NoChatBranch",
        "Move the change from $ChangeCommit into shared commit $BaseCommit, replay descendants, and force-push with leases")) {
    return
}

Invoke-Git @('fetch', $Remote)
$remoteMain = Invoke-Git @('rev-parse', '--verify', "refs/remotes/$Remote/$MainBranch^{commit}")
$remoteChat = Invoke-Git @('rev-parse', '--verify', "refs/remotes/$Remote/$ChatBranch^{commit}")
$remoteNoChat = Invoke-Git @('rev-parse', '--verify', "refs/remotes/$Remote/$NoChatBranch^{commit}")

$localMain = Invoke-Git @('rev-parse', '--verify', "refs/heads/$MainBranch^{commit}")
$localChat = Invoke-Git @('rev-parse', '--verify', "refs/heads/$ChatBranch^{commit}")
$localNoChat = Invoke-Git @('rev-parse', '--verify', "refs/heads/$NoChatBranch^{commit}")
if ($localMain -ne $remoteMain -or $localChat -ne $remoteChat) {
    throw 'Local main and chat branches must match their remote tracking branches before rewriting.'
}
if ($localNoChat -ne $change -or ($remoteNoChat -ne $base -and $remoteNoChat -ne $change)) {
    throw "Expected local $NoChatBranch at ChangeCommit and its remote at BaseCommit or ChangeCommit."
}

$backupPrefix = "refs/codex/history-rewrite-backups/$(Get-Date -Format 'yyyyMMdd-HHmmss')"
$backupRefs = @{
    $MainBranch = "$backupPrefix/$MainBranch"
    $ChatBranch = "$backupPrefix/$ChatBranch"
    $NoChatBranch = "$backupPrefix/$NoChatBranch"
}
$originalTips = @{
    $MainBranch = $localMain
    $ChatBranch = $localChat
    $NoChatBranch = $localNoChat
}
foreach ($branch in $backupRefs.Keys) {
    Invoke-Git @('update-ref', $backupRefs[$branch], $originalTips[$branch]) | Out-Null
}

$pushCompleted = $false
try {
    Invoke-Git @('switch', '--detach', $base) | Out-Null
    Invoke-Git @('cherry-pick', '--no-commit', $change) | Out-Null
    Invoke-Git @('commit', '--amend', '--no-edit') | Out-Null
    $newBase = Invoke-Git @('rev-parse', 'HEAD')

    Invoke-Git @('rebase', '--rebase-merges', '--onto', $newBase, $base, $MainBranch) | Out-Null

    if ($localChat -eq $localMain) {
        Invoke-Git @('branch', '--force', $ChatBranch, $MainBranch) | Out-Null
    }
    else {
        Invoke-Git @('rebase', '--rebase-merges', '--onto', $newBase, $base, $ChatBranch) | Out-Null
    }

    # This branch contains only the shared base plus the change being folded into it.
    Invoke-Git @('branch', '--force', $NoChatBranch, $newBase) | Out-Null

    $pushArgs = @(
        'push', '--atomic',
        "--force-with-lease=refs/heads/$MainBranch`:$remoteMain",
        "--force-with-lease=refs/heads/$ChatBranch`:$remoteChat",
        "--force-with-lease=refs/heads/$NoChatBranch`:$remoteNoChat",
        $Remote,
        "refs/heads/${MainBranch}:refs/heads/${MainBranch}",
        "refs/heads/${ChatBranch}:refs/heads/${ChatBranch}",
        "refs/heads/${NoChatBranch}:refs/heads/${NoChatBranch}"
    )
    Invoke-Git $pushArgs | Write-Host
    $pushCompleted = $true

    Invoke-Git @('switch', $currentBranch) | Out-Null
    foreach ($ref in $backupRefs.Values) {
        Invoke-Git @('update-ref', '-d', $ref) | Out-Null
    }

    Write-Host "History rewrite completed. Shared base: $newBase"
}
catch {
    if (-not $pushCompleted) {
        & git rebase --abort 2>$null | Out-Null
        foreach ($branch in $backupRefs.Keys) {
            & git update-ref "refs/heads/$branch" $backupRefs[$branch] 2>$null
        }
        & git switch $currentBranch 2>$null | Out-Null
    }

    throw
}
