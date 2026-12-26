# The address

Your phone approves on a page that the host serves. That page needs an https address that your phone can open, and the
passkey on your phone only works at the address it was made for. So choose one that can stay.

## With Tailscale

Tailscale gives your Mac a name that only your own devices can open, such as `https://mac.tail1234.ts.net:17790`. Setup finds
it and connects it to the host. If Tailscale asks you to turn on MagicDNS or HTTPS first, it prints a link for that.

The name goes into the public lists of web certificates, as every name with a certificate does. If you want another, rename the
Mac in Tailscale before setup.

**Keep the name.** When you rename a Mac, Tailscale follows by itself, and then the phone can't approve any more. To prevent
that, open the Machines page of Tailscale's admin console, choose **Edit machine name** in the Mac's menu, and untick
**Auto-generate from OS hostname**. If it happened already, change the name back there.

## The Mac opens it, but the phone doesn't

Try these in order. After each one, turn Tailscale off and on again on the phone.

1. Is Tailscale connected on the phone, and signed in to the same account as the Mac?
2. Another VPN, or an app that changes the phone's DNS, may answer for Tailscale's names and get them wrong. Turn it off or
   remove it.
3. Other people cured the same trouble with a setting that Tailscale doesn't document. In the admin console, under Access
   controls, open the JSON editor and add this beside what is there:

   ```json
   "nodeAttrs": [{"target": ["*"], "attr": ["disable-split-dns-when-no-custom-resolvers"]}]
   ```

   They tell about it in [Tailscale's issue 19147](https://github.com/tailscale/tailscale/issues/19147), which is still open.

## An address of your own

Any https address works if your phone trusts its certificate and whatever serves it passes everything on to
`http://127.0.0.1:7790` on the host. It has to leave the `Host` header as it was. In Caddy that is one line:

```
approve.example.org {
    reverse_proxy 127.0.0.1:7790
}
```

Whoever runs that server can see what the page shows, but not approve anything. Don't put a login page of its own in front if
other computers are to join, because they use the same address.

## Moving to another address

Put the new one in a file, `{"origin": "https://new.example.org"}`, and run on the host:

```sh
sudo vault-approval host setup --change FILE
```

It moves and then sets up the phone again. Every other computer has to `leave` and join again.
