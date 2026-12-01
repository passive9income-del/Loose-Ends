# Loose Ends

Loose Ends tracks promises, unanswered questions, decisions waiting on a dependency, and dated follow-ups. When the matching event arrives, the loop appears in **Ready** with the original quote, its date, and the evidence that brought it back.

## Open the ledger

1. Extract the whole ZIP into a folder you plan to keep. Loose Ends needs Node.js 22.13 or newer on Windows. [Download Node.js](https://nodejs.org/en/download)
2. Double-click **Open Loose Ends.cmd**. This starts the local monitor and opens the ledger in your browser. If the browser does not open, visit [the local ledger](http://127.0.0.1:48173/).
3. Choose **View sample loops** for an example. Use **Back to your ledger** to start tracking your own.
4. Choose **New loop**, enter the original quote or note, and choose what should bring it back. Add the original time and link if you have them. An item can also stay open while you decide what to wait for.

Select a loop to read its receipt. **Edit** changes the tracking rule, **Close loop** marks it complete, and **Dismiss** moves it out of active tracking. You can reopen it from **Archive**. The **Event sources** panel shows which connections are active.

## Turn on capture in Codex

1. Run **Install in Codex.cmd** from the extracted folder. Keep that folder available and restart Codex after installation.
2. In the Codex desktop app, open **Settings → Hooks** or select **Review hooks** in the composer. In the Codex CLI, use `/hooks`. Review and explicitly trust the Loose Ends hooks before using them, then start or reopen a local chat. [Codex hook review](https://learn.chatgpt.com/docs/hooks#plugin-bundled-hooks)
3. Try “Track this in Loose Ends. I’ll decide after the refund email for order 123 arrives.” Once you give Codex the matching sender and subject terms, it can attach the trigger. The ledger also accepts manual entries and edits.

If the Codex command-line launcher is unavailable, open PowerShell from the extracted folder and run the following to open the local plugin page in the desktop app. [Codex desktop links](https://learn.chatgpt.com/docs/reference/commands#local-plugin)

```powershell
$marketplace = (Resolve-Path '.\.agents\plugins\marketplace.json').Path
Start-Process ('codex://plugins/loose-ends?marketplacePath=' + [Uri]::EscapeDataString($marketplace))
```

The trusted hooks look at new messages in supported local Codex chats. They capture clear candidates and let Codex review them, including when an answer may close an open question. Check the ledger for important promises and deadlines. Capture depends on the wording and hook availability. Chats from before installation and cloud-only sessions are outside that capture. Ready items appear in the ledger as events arrive. Codex can bring them up on a subsequent turn in a hooked local chat. [Local and cloud hook support](https://learn.chatgpt.com/docs/hooks#hooks-with-cloud-orchestration)

## Connect what you’re waiting for

### Refund and other email

Run **Connect Mail.cmd** and enter the IMAP server, your mailbox login, and an app password supported by your provider. Use a provider that supports IMAP IDLE over TLS. For Gmail, the server is `imap.gmail.com` and eligible Google accounts can generate an app password with 2-Step Verification enabled. The package ships without a connected mailbox. [Google app password setup](https://support.google.com/mail/answer/185833?hl=en)

The setup restarts the monitor. Check **Event sources** for the email status. Create an email trigger with the sender address and the words or reference that will appear in the subject. Every term must match. For example, use `refunds@store.example` with `refund, order 123`. The monitor opens the selected mailbox read-only and reads only its headers. Match evidence includes the sender, subject, and the mailbox’s arrival time, plus a Gmail search link when available.

The first successful connection starts with new arrivals. A later reconnect catches up from the last saved mailbox position when the server still has the messages. Windows protects the app password for the account that saved it. To remove the saved connection, run `& '.\Connect Mail.cmd' -Disconnect` in PowerShell from the extracted folder.

### Price changes

For Coinbase Exchange, create a price rule with an identifier such as `coinbase:BTC-USD` and a currency of `USD`. Loose Ends subscribes to Coinbase’s public price stream while the rule is waiting. For a different price, such as a specific retail product, create a rule with a stable item ID or URL and have your price source send an event with that same identifier. [Coinbase Exchange price stream](https://docs.cdp.coinbase.com/exchange/websocket-feed/channels#ticker-channel)

If a retailer or price tracker emails you when the price drops, you can also use an email rule that matches the retailer’s sender and the item name in the alert subject.

**Falls below** and **Goes above** match a price strictly on the specified side of the threshold. **Crosses below**, **Crosses above**, and **Changes** use a previous observation. You can enter a starting price or let the first observation establish one. Brief price moves may be missed if the feed combines trades or the monitor is disconnected.

### Deadlines and fallbacks

Choose a deadline to bring a loop back at a specific local date and time. **Alert ahead by (minutes)** moves the alert that many minutes earlier. For email, price, or named events, **Add a fallback deadline** brings the loop back when the event or fallback becomes actionable, whichever the monitor gets to first. The receipt identifies the trigger that fired. Fallback evidence shows the time to check back.

The monitor continues running after the browser tab closes. Keep Windows awake and the monitor running for timely alerts. Open the ledger again after restarting Windows or signing back in. The monitor checks overdue deadlines when it starts again. Mail and Coinbase require internet access. Named events require their producer to reach the running local monitor. The ledger and local clock still work offline.

## Feed in a named event or another price

The monitor accepts a JSON `POST` at `http://127.0.0.1:48173/api/events`. Keep the bearer token private and use it only in a trusted local producer. Use an event ID that is stable across delivery retries. The monitor returns which loops matched and ignores duplicate deliveries.

The PowerShell examples below use fictional data. Create a test loop first, then run the corresponding example from the extracted folder with the monitor running. Set the timestamps to the source’s actual observation times in a real integration.

```powershell
$token = (node .\plugins\loose-ends\cli.js event-token).Trim()
$eventUrl = 'http://127.0.0.1:48173/api/events'
$headers = @{ Authorization = "Bearer $token" }
```

Choose **Named event arrives** and enter event name `application.approved` and subject identifier `application-410`. A local producer can send that exact event name and subject.

```powershell
$payload = @{
    id = 'application-410-approval-1'
    kind = 'event'
    name = 'application.approved'
    subject = 'application-410'
    at = [DateTimeOffset]::UtcNow.ToString('o')
    source = 'Example application system'
    title = 'Application approved'
    text = 'Application 410 changed to Approved.'
} | ConvertTo-Json
Invoke-RestMethod -Uri $eventUrl -Method Post -Headers $headers `
    -ContentType 'application/json' -Body $payload
```

For an external price source, choose **Price moves** and enter item identifier `headphone-model-42`, currency `USD`, and condition **Falls below** `100`. The price value is a JSON number. The source may also include `url` for a link to the original evidence.

```powershell
$payload = @{
    id = 'headphone-model-42-observation-1'
    kind = 'price'
    subject = 'headphone-model-42'
    currency = 'USD'
    price = 94.50
    at = [DateTimeOffset]::UtcNow.ToString('o')
    source = 'Example price feed'
    title = 'Observed price for model 42'
} | ConvertTo-Json
Invoke-RestMethod -Uri $eventUrl -Method Post -Headers $headers `
    -ContentType 'application/json' -Body $payload
```

## Monitor and data controls

Run these in PowerShell from the extracted folder.

```powershell
node .\plugins\loose-ends\cli.js open
node .\plugins\loose-ends\cli.js status
node .\plugins\loose-ends\cli.js stop
node .\plugins\loose-ends\cli.js start
node .\plugins\loose-ends\cli.js restart
```

The ledger, including quotes and matching evidence, is stored in `%LOCALAPPDATA%\Loose Ends` under your Windows account. The default address accepts connections only from this computer. The trusted Codex integration can read relevant ledger receipts into your chat. Email connects to the server you choose and Coinbase price rules connect to Coinbase. To turn off Codex capture, disable the plugin’s hooks and use the ledger manually.
