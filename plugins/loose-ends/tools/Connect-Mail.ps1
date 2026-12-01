param(
    [string]$DataDir = $env:LOOSE_ENDS_DATA,
    [string]$MailHost,
    [ValidateRange(1, 65535)][int]$Port = 993,
    [string]$MailUser,
    [string]$Mailbox = 'INBOX',
    [switch]$Disconnect
)

$ErrorActionPreference = 'Stop'
if (-not $DataDir) {
    $DataDir = Join-Path $env:LOCALAPPDATA 'Loose Ends'
}
$DataDir = [IO.Path]::GetFullPath($DataDir)
$settingsPath = Join-Path $DataDir 'mail-config.json'

if ($Disconnect) {
    if (Test-Path -LiteralPath $settingsPath -PathType Leaf) {
        Remove-Item -LiteralPath $settingsPath
    }
    Write-Host 'The saved email connection has been removed. Restart Loose Ends to stop watching mail.'
    return
}

if (-not $MailHost) { $MailHost = Read-Host 'IMAP server, for example imap.gmail.com' }
if (-not $MailUser) { $MailUser = Read-Host 'Mailbox login, usually your email address' }
$MailHost = $MailHost.Trim()
$MailUser = $MailUser.Trim()
$Mailbox = $Mailbox.Trim()
if ($MailHost -notmatch '^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$' -or -not $MailUser -or $Mailbox -notmatch '^[\x20-\x7e]+$') {
    throw 'Enter an IMAP hostname, a mailbox login, and an ASCII folder name.'
}
$mailPassword = Read-Host 'IMAP app password' -AsSecureString
if (-not $mailPassword -or $mailPassword.Length -eq 0) { throw 'An IMAP app password is required.' }
$protected = ConvertFrom-SecureString -SecureString $mailPassword
$mailPassword.Dispose()
$settings = [ordered]@{
    version = 1
    host = $MailHost
    port = $Port
    user = $MailUser
    mailbox = $Mailbox
    protectedPassword = $protected
} | ConvertTo-Json

[void][IO.Directory]::CreateDirectory($DataDir)
$temporary = Join-Path $DataDir ('mail-config-' + [Guid]::NewGuid().ToString('N') + '.tmp')
[IO.File]::WriteAllText($temporary, $settings, [Text.UTF8Encoding]::new($false))
Move-Item -LiteralPath $temporary -Destination $settingsPath -Force
Write-Host 'Email settings saved for the current Windows user. Restart Loose Ends to connect.'
