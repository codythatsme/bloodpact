# Notifications

When something needs you, the host sends one small message to one address that you choose. Whatever is at that address
rings your phone: Home Assistant, ntfy, a chat app, or something you wrote.

A notification is only the doorbell. Nothing in it, and nothing the service answers, can approve anything. It never has a
password in it, and never the words an agent wrote. You approve on the host's own page, with Face ID.

You don't need one. Without it, open the host's address on your phone and it shows what is waiting.

## Connect a service

1. In Terminal on the host, make an empty file and open it:

   ```sh
   touch notify.json && open -e notify.json
   ```

2. Paste a recipe from below into it, fill in the parts in capitals, and save it.
3. In the same Terminal window, run:

   ```sh
   sudo vault-approval host setup --change notify.json
   ```

   It checks the file, and then sends a test to your phone.
4. Delete `notify.json`. It has a key in it.

To turn notifications off, do the same with a file that says `{"notify": null}`.

## Home Assistant

You need its app on your phone. In your profile, under Security, create a long-lived access token. To find the name of your
phone, look for `notify.mobile_app_` under Settings > Tools > Actions, or in an older version Developer tools > Actions. This works
for an iPhone and for Android.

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

The topic goes in the body, and not in the address. If yours needs a sign-in, add
`"headers": {"Authorization": "Bearer YOUR-TOKEN"}` next to `body`.

## Chat apps

Telegram, with a bot of your own:

```json
{
  "notify": {
    "url": "https://api.telegram.org/botYOUR-BOT-TOKEN/sendMessage",
    "body": {"chat_id": "YOUR-CHAT-ID", "text": "{{title}}\n{{link}}", "link_preview_options": {"is_disabled": true}}
  }
}
```

Slack, with an incoming webhook:

```json
{"notify": {"url": "https://hooks.slack.com/services/YOUR/WEBHOOK/ADDRESS", "body": {"text": "{{title}}\n{{link}}"}}}
```

Discord, with a webhook. `wait=true` makes it say when a message wasn't saved:

```json
{"notify": {"url": "https://discord.com/api/webhooks/YOUR/WEBHOOK?wait=true", "body": {"content": "{{title}}\n{{link}}"}}}
```

Some chat apps open links in a browser of their own, where Face ID doesn't work for this page. If that happens, look in the
app's settings for a way to open links in Safari or Chrome.

## Anything else

Leave `body` out, and the host sends its own event as JSON:

```json
{"v": 1, "event": "request", "title": "Release Demo to Linux box", "message": "An agent on Linux box wants to use this. Tap to see what for.", "link": "https://host.example/a/2B7E151628AED2A6ABF7158809CF4F3C"}
```

| `event` | When | `link` opens |
| --- | --- | --- |
| `request` | An agent asks for something | that request |
| `join` | A new computer wants to join | the characters to compare |
| `removed` | A computer can no longer ask | what is waiting |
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
  it. The host's log says what the service answered. An answer doesn't mean that your phone rang, so run
  `vault-approval test` after any change.
- **The address** has to start with `https://`. Only a service on the host itself may use `http://127.0.0.1`.
- **Your own certificate.** If the service has a certificate that no public authority signed, add its fingerprint to
  `pins`, as for any other site.
