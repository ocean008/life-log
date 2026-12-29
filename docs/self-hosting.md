# Use Life Log on a phone or another computer

[Home](../README.md) · [Installation](installation.md) · [Privacy](privacy.md)

Start with a working local installation. This setup uses one always-on host, one user and a private HTTPS address. The phone and computer share one server. Each browser keeps its own offline state.

## Set up private access

1. Install Tailscale on the host and phone. Sign in and limit access to the intended user and devices. Check the [Tailscale Serve guide](https://tailscale.com/docs/features/tailscale-serve) for HTTPS requirements and identity headers.
2. Check `tailscale serve status` for existing routes. Use a dedicated host or a free HTTPS root. Stop the local web process before configuring the route.
3. Run `tailscale serve --bg http://127.0.0.1:3210` on the host. Follow the setup prompt if needed. Record the HTTPS hostname privately. Use Serve only. Funnel would expose a service publicly.
4. In the checkout, replace both sample values below. Use the exact lowercase hostname without a scheme or slash and the exact Tailscale login. Keep these values out of source control and public logs.

```sh
export LIFELOG_HOME="$HOME/.life-log"
export LIFELOG_HOST="journal.example.ts.net"
export LIFELOG_LOGIN="reader@example.invalid"
npm start
```

5. On the connected phone, open the HTTPS address printed by Serve. Check **Synced** and confirm your test recap appears. On iPhone, use Safari’s Share menu and choose **Add to Home Screen** if available. Open the installed app online once before testing offline use.

## Check the access boundary

The server requires a matching host and Tailscale login header when either remote variable is set. It relies on Serve to supply the identity. Keep the app bound to 127.0.0.1. A directly exposed port or an untrusted proxy could allow forged headers. Other processes on the host must also be trusted.

With remote mode active, this local request without an authenticated identity should return **403**.

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3210/api/entries
```

A fresh browser outside your private network should have no access to the server. Previously synced devices may still display cached records offline. If you see unexpected access, stop the web process and review your network and proxy settings.

To return to local mode, stop the server, remove the dedicated Serve route, confirm it is gone with `tailscale serve status`, then run `unset LIFELOG_HOST LIFELOG_LOGIN` and restart. Keep the same data path.
