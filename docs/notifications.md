# Notifications

Open the host address in your enrolled browser to check for requests at any time. To get alerts as well, connect one webhook on the host. A notification links to the request. The link alone doesn't let anyone read it or deny it.

If the browser has lost its cookie, tap **Unlock requests** and use your existing passkey. This restores access to the inbox and the linked request. To approve, review the details, tap **Approve** and confirm separately with your passkey.

## Connect a webhook

If your endpoint accepts the [default JSON event](#anything-else), enter the URL at a hidden prompt.

```sh
sudo bloodpact host notifications
```

Use HTTPS, or HTTP on `127.0.0.1` for a service running on the host. Approve the test on the phone. If delivery fails, check the URL or turn off notifications before retrying. The new settings take effect before the test.

```sh
sudo bloodpact host notifications --off
```

## Customize headers or the body

Choose one of the recipes below. Treat the whole file as a credential. Quit agents and use an editor you trust on the host. For example, this creates a private temporary file, opens it in a terminal editor and removes it on exit.

```sh
(
  umask 077
  settings=$(mktemp) || exit 1
  trap 'rm -f "$settings"' EXIT
  vi -n "$settings" && sudo bloodpact host setup --change "$settings"
)
```

Paste the complete JSON recipe, replace all uppercase placeholders and save. Setup hides webhook details in its preview. It replaces the entire notification configuration.

## Home Assistant

Use the mobile app's `notify.mobile_app_…` action and a long-lived access token for the host. Substitute the action name and token in this example.

```json
{
  "notify": {
    "url": "http://127.0.0.1:8123/api/services/notify/mobile_app_YOUR_PHONE",
    "headers": {"Authorization": "Bearer YOUR-TOKEN"},
    "body": {
      "title": "{{title}}",
      "message": "{{message}}",
      "data": {
        "url": "{{link}}",
        "clickAction": "{{link}}",
        "ttl": 0,
        "priority": "high",
        "push": {"interruption-level": "time-sensitive"}
      }
    }
  }
}
```

This is for Home Assistant on the same computer as the host. For one on another computer, use its `https://` address.

## ntfy

Install the ntfy app and subscribe to a topic with a long random name. On ntfy.sh, whoever knows the name can read what is
sent there, and can also send to it.

```json
{
  "notify": {
    "url": "https://ntfy.sh/",
    "body": {"topic": "YOUR-LONG-RANDOM-TOPIC", "title": "{{title}}", "message": "{{message}}", "click": "{{link}}", "priority": 4}
  }
}
```

Put the topic in the body. If yours needs a sign-in, add
`"headers": {"Authorization": "Bearer YOUR-TOKEN"}` next to `body`.

## Chat apps

For Telegram, create a bot and choose its destination chat.

```json
{
  "notify": {
    "url": "https://api.telegram.org/botYOUR-BOT-TOKEN/sendMessage",
    "body": {"chat_id": "YOUR-CHAT-ID", "text": "{{title}}\n{{link}}", "link_preview_options": {"is_disabled": true}}
  }
}
```

For Slack, create an incoming webhook.

```json
{"notify": {"url": "https://hooks.slack.com/services/YOUR/WEBHOOK/ADDRESS", "body": {"text": "{{title}}\n{{link}}"}}}
```

For Discord, create a webhook and keep `wait=true` to request confirmation.

```json
{"notify": {"url": "https://discord.com/api/webhooks/YOUR/WEBHOOK?wait=true", "body": {"content": "{{title}}\n{{link}}"}}}
```

Some chat apps open links in their own browser. If it can't use your passkey, open the link in Safari or Chrome.

## Anything else

Omit `body` to receive the default JSON event.

```json
{"v": 1, "event": "request", "title": "Release Demo to Linux box", "message": "An agent on Linux box wants to use this.", "link": "https://host.example/a/2B7E151628AED2A6ABF7158809CF4F3C"}
```

| `event` | When | `link` opens |
| --- | --- | --- |
| `request` | An agent asks for something | that request |
| `join` | A new computer wants to join | the characters to compare |
| `removed` | A computer can no longer ask | what is waiting |
| `removal_unsaved` | A computer is blocked until restart and the owner needs to retry removal | what is waiting |
| `phone` | One more phone can approve | what is waiting |

Within `"v": 1` no field is renamed or removed, and none gets another meaning. New fields and new kinds of event may be
added, so ignore the ones you don't know. Treat `title` and `message` as plain text.

If your service wants other names, write the `body` it expects. `{{event}}`, `{{title}}`, `{{message}}` and `{{link}}` are
filled in, anywhere inside a text.

## Good to know

- **What the service sees.** The title and the message name the login, the computer and, for a `use`, the website. The link
  has the host's address. To keep the names to yourself, write your own words in the body in place of both `{{title}}` and
  `{{message}}`, and keep `{{link}}`.
- **When it fails.** Any answer from 200 to 299 counts as delivered. The host doesn't follow redirects, and waits 15 seconds
  at most. If the message can't be delivered, the request ends and the agent is told why, unless you are already looking at
  it. The host's log records the service name and result. An answer doesn't mean that your phone rang, so run
  `bloodpact test` after any change.
- **The address** has to start with `https://`. Only a service on the host itself may use `http://127.0.0.1`.
- **Your own certificate.** If the service has a certificate that no public authority signed, see [certificate pins](maintenance.md#certificate-pins).
