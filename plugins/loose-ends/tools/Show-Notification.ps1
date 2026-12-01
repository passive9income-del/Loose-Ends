param([string]$EncodedMessage, [string]$LedgerUrl)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$notice = New-Object System.Windows.Forms.NotifyIcon
$notice.Icon = [System.Drawing.SystemIcons]::Information
$notice.Text = 'Loose Ends'
$notice.Visible = $true
$notice.BalloonTipTitle = 'Loose Ends'
$notice.BalloonTipText = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($EncodedMessage))
$notice.add_BalloonTipClicked({ Start-Process $LedgerUrl }.GetNewClosure())
$notice.ShowBalloonTip(8500)
$until = [DateTime]::UtcNow.AddSeconds(12)
try {
    while ([DateTime]::UtcNow -lt $until) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 200
    }
} finally {
    $notice.Dispose()
}
