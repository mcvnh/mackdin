# How to share a circuit or embed it in a web page

Send someone a link and they can run your circuit in their browser, without an account. They can flip switches and press buttons, but not change your original.

You need to [sign in](saving.md#in-your-account) to make a link. Without an account, you can [send a file](#share-without-an-account) instead.

## Share a circuit

1. Choose **Share** in the toolbar.
2. Add a **Description** if you like. It appears when the link is pasted in a chat.
3. Choose **Share**, then **Copy** next to **Link**.

## The two kinds of link

MackDin picks the kind for you, depending on where the circuit is saved.

| | Circuit link | Snapshot link |
| --- | --- | --- |
| When | The circuit is in your account | It's in this browser or Google Drive, or too big for your account |
| Shows | Your latest saved version, within about a minute | The circuit as it was when you made the link |
| After you change the circuit | Nothing to do | Make a new link |
| To end it | **Stop sharing** | Delete it under **Your snapshot links** |
| Limit | One per board | 10 links, 32 KB each |

## Who can see it

- **Anyone with the link.** Don't share anything private.
- Search engines are asked not to list it, unless you turn on **Let search engines list this link**.
- A link doesn't show your name or email address.

## What people can do with a link

They see **Read-only** at the top. They can run it, look at values, and operate switches and push buttons. **Duplicate to edit** gives them their own copy, and yours doesn't change.

## Embed it in a web page

1. Share the circuit as above.
2. Choose **Copy** next to **Embed in a web page**.
3. Paste the code into your page's HTML.

Readers can run the circuit, move parts, and choose **Reset** to start again. The button at the top right opens the [Actions](interface.md#actions) list, for circuits with switches and other parts to operate. Scrolling over the circuit scrolls your page. To zoom, readers hold `Ctrl` (`Cmd` on a Mac) and scroll, or pinch. Nothing they do is saved. Your site must allow `iframe` code; some blog services don't.

If the circuit has a [breadboard](breadboard.md) or [perfboard](perfboard.md) layout that you changed or routed, readers can switch to it. To show it first, choose it under **The embed starts with** before you copy the code.

## Share without an account

Press `Ctrl Shift S` to download the circuit, and send the file. The other person opens it with **Import…** in **My circuits**.

For just a picture, use [**Download image**](editor.md#save-a-picture).

> On a copy of MackDin that has no accounts, **Share** gives a long link that contains the whole circuit.

## Related

- [Workflow: publish a circuit for a class](workflows.md#publish-a-circuit-for-a-class)
- [Troubleshooting: links](troubleshooting.md#sharing)
