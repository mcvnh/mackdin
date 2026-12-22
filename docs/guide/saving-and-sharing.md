# Saving and sharing

## Where circuits are saved

`Ctrl S` saves the open circuit and `Ctrl O` opens **My circuits**. A dot next to the title means there are unsaved changes.

| Place | Good for | Limits |
| --- | --- | --- |
| **This browser** | Working without an account | Browser storage. Clearing site data deletes the circuits |
| **Your account** | Opening circuits on any device, and links that stay up to date | 3 boards of up to 20 parts, 32 KB each |
| **Google Drive** | Larger or many circuits | Your Drive space |

Accounts and Google Drive appear only on sites that have set them up.

The open circuit is also kept between visits, so a reload or a closed tab doesn't lose it.

### In your account

After you sign in, a circuit you edit is saved to your account by itself, a second or two after each change. Opening an example doesn't use up a board until you change it. Circuits you saved in this browser or in Drive stay there.

If the account is full or the circuit is too big, MackDin says so and offers Google Drive or this browser instead.

If the circuit was changed on another device, automatic saving stops for it. **Save** then asks whether to overwrite that version or save yours as a copy.

The first time you sign in, MackDin offers to copy the circuits in this browser to your account.

### In Google Drive

Connect it from the **Google Drive** tab in *My circuits*. You don't need a MackDin account. Circuits are files in a **MackDin** folder, and MackDin can see only the files it made. Your Google access stays in the browser tab and lasts up to an hour, so Drive asks again now and then.

Deleted circuits go to Drive's trash.

### As files

- `Ctrl Shift S` downloads the open circuit as a JSON file.
- **Export all** downloads everything in the current tab of *My circuits* as one file. Do this now and then if you save in the browser.
- **Import…** reads either kind. It adds circuits and never overwrites one.

The [file format](../reference/file-format.md) is documented.

## Sharing

Sign in and choose **Share**. What you get depends on where the circuit is saved.

| | Circuit link | Snapshot link |
| --- | --- | --- |
| Address | `/c/<id>` | `/s/<id>` |
| When | The circuit is in your account | It's in the browser or Drive, or it doesn't fit your account |
| Shows | Your latest saved version, within a minute | The circuit when you made the link |
| To end it | **Stop sharing** | Delete it under **Your snapshot links** |
| Limit | One per board | 10 links, 32 KB each |

People with the link can run the circuit and flip switches, but not change it. **Duplicate to edit** gives them their own copy.

In chat apps and on social sites, a link shows the title, a description and a picture. Search engines are asked not to list it unless you tick **Let search engines list this link**.

On a site without accounts, **Share** gives a long link with the whole circuit packed into the part after `#`. That part never reaches a server.

### Embedding

The Share dialog also gives code for a web page:

```html
<iframe src="https://mackdin.com/e/Ab3dEf9hKm" title="RC filter" width="720" height="480" style="border:1px solid #ddd;border-radius:8px" loading="lazy" allow="clipboard-write"></iframe>
```

Readers can run the circuit, move parts and press **Reset**. Nothing they do is saved.

## Deleting your account

Choose your picture in the toolbar, then **Delete account**. This removes the account, its circuits, components and links, and can't be undone. Circuits in this browser and in Google Drive stay. The [privacy policy](../../public/privacy.html) describes what is stored.
