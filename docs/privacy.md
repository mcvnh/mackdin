# Privacy

> **Draft for whoever runs this site.** It describes what the OpenCircuits code stores. Fill in who runs the site and how to reach them, and check it against the law that applies to you before you publish it.

**Who runs this site:** _name and contact address_

## Without an account

OpenCircuits runs in your browser. Simulations run on your own computer. Circuits you save without signing in stay in your browser's storage and are never sent to us. On a site without accounts, share links carry the circuit in the part of the address after `#`, which browsers don't send to servers. Short share links (`/s/…`) and embeds need an account to make; opening one fetches that circuit from our server, and needs no account.

## With an account

When you sign in with Google or GitHub, we store:

- **Your profile:** your name, email address and profile picture link, as your Google or GitHub account provides them.
- **Your sign-in link:** your Google or GitHub account ID, and the access tokens they return. The tokens are stored encrypted. OpenCircuits doesn't use them to access your Google or GitHub account.
- **Sessions:** for each device you are signed in on, a session ID, when it expires, its IP address and its browser's user agent. Sessions expire after 7 days of inactivity.
- **Circuits you save to your account:** their titles, contents and when they were created and changed.
- **Your components:** the components in My components, with their contents, so they follow you to other devices.
- **Share links you make:** a copy of the circuit as it was when you made the link, its title and when it was made. **Anyone who has a share link can open that circuit**, and pages that embed it show it to their visitors. The link doesn't show your name or email address. You can delete your links in the Share dialog.

This data is stored in a Cloudflare D1 database and used only to sign you in, to keep your circuits and components, and to serve the share links you make. We don't use it for advertising, we don't sell it, and we don't share it, except with Cloudflare, which hosts the site, and the sign-in provider you choose.

## AI assistant

The AI assistant uses an API key you enter, with a provider you choose (such as Anthropic, OpenAI or Google). The key is stored only in your browser, for the current tab unless you choose to remember it on your device, and is sent only to that provider. When you use the assistant, your messages and the circuit on the board are sent directly from your browser to that provider and handled under its terms and privacy policy. None of this passes through or is stored on our servers.

## Google Drive

If you connect Google Drive, the circuits and components you save there are files in an "OpenCircuits" folder in your own Drive, kept under Google's terms and privacy policy. OpenCircuits asks Google only for access to files it creates, so it can't read anything else in your Drive. Google's access token stays in your browser for up to an hour and is sent only to Google. None of these files or tokens pass through or are stored on our servers. To stop access, choose **Disconnect** in My circuits, or remove OpenCircuits in your Google Account's security settings.

## Deleting your data

You can delete your account at any time: open **Account** (your picture in the toolbar) and choose **Delete account**. This immediately deletes your profile, sessions, every circuit and component saved in your account, and your share links, which stop working. Circuits saved in your browser or your Google Drive are not affected. Use **Export all** in *My circuits* first if you want to keep a copy.

## Cookies

Signing in sets one cookie that keeps you signed in. It is needed for accounts to work and isn't used for tracking. The site uses no analytics or advertising cookies.
