---
title: Files in the chat
description: How to send files to the assistant, how the assistant sends files back, the limits and how the app serves files. Read before you share files in the chat.
order: 3
---

# Files in the chat

You can attach files to your chat messages, and the assistant can attach files from its machine to its messages. The app keeps all chat files as part of the chat history.

## How to use it

Attach files to a message in the chat, drop them on the chat, or paste them. In the Android app, files and links shared from other apps go to the draft of the main chat (see [Android app](../setup/android-app.md)). On desktop browsers, the paperclip button opens the file picker. On phones and in the Android app, it opens a menu with **Upload file** and **Take photo**. **Take photo** opens the camera and attaches the photo as `photo-<date>-<time>.jpg` in the Android app; in a phone browser, the browser decides the name. A paste with files attaches the files and adds no text, so a copied file does not also add its name. A paste of text adds only the text, also when it comes with images, such as the picture of the text that office apps add. A message has at most {{files.perMessage}} files of at most {{files.maxSize}} each. The chat shows PNG, JPEG, GIF and WebP images in the message. MP4 and WebM videos and MP3, M4A, Ogg, WAV and WebM audio get a player in the message.

With two or more files, the message box shows the count and total size. To see all the files, scroll down on a computer or swipe the row sideways on a phone. Select a shortened name to see the full name. Select the cross to remove the file before sending.

A message shows its files below the text, in the order they were attached. Several images show in rows at one height, a video or audio file has a player above its name, and other files show as a list with name and size.

Tap an image or a file name in the chat to open it in the media viewer. The viewer steps through all the files of the same thread: swipe, use the arrow keys or select the arrows beside the file. On phones the arrows sit below the file, beside the file count. Pull down, press Esc or go back to close the viewer and return to your reading position. Each kind of file has its own preview:

- **Images**: pinch, double-tap or press `+` and `-` to zoom.
- **PDF**: the pages scroll down. Use the zoom buttons, pinch, or press `+` and `-` to zoom. The viewer shows the current page and zoom level. On phones the page number appears below the file name.
- **Text and code**: the viewer shows the file as plain text, with colors for common code formats. It shows at most the first {{files.textPreviewMax}} of a file, with a note when the file is larger.
- **Video and audio**: the browser's own player. Only the video and audio types above play; other types show as other files.
- **Other files**: the name, size, **Download** and, where supported, **Share**.

If a preview fails, select **Retry** or **Download**. The bottom bar shows the sender, date and start of the message. Tap the message to expand it, then choose **Read all in chat** to open the full message.

File actions are unavailable during a share or copy. On phones, **More actions** contains **Share**, **Copy image** and **Info**.

- **Download**: saves the file. In the Android app, the file goes to Downloads.
- **Share**: opens the system share sheet, when the device supports it.
- **Copy image**: copies an image to the clipboard, when the browser supports it.
- **Show in chat**: closes the viewer and shows the message with the file.
- **Open in new tab**: for images, videos and audio, on desktop browsers only.
- **Info**: the name, size, type, date, sender and thread of the file.

To get a file from the assistant, ask for it. For example: "Send me the report as a PDF."

To see all files and links of the chat, open **Media, links and docs** from the menu in the chat header or from the thread actions. It opens next to the chat, or in place of the chat on small screens. It has three tabs:

- **Media**: images and videos as a grid.
- **Docs**: all other files, with name, size and date.
- **Links**: the web links in the messages of you and the assistant, with the link text, the domain and the date. A link with a [preview](chat.md#link-previews) also shows its image and title, plus a description on desktop.

Each tab shows the result count and groups items by month, newest first. Search finds files by name and links by URL or link text. The filters choose the sender, the file type (on the Docs tab), a date range, and the main chat or this thread or all threads. On phones, tap **Filters** to change the filters. Close the filters and tap a label below the search box to remove it, or choose **Clear filters** while the filters are open. With **All threads**, documents and links show the thread name. Media and docs open in the media viewer, which then steps through the same filtered list. Links open in a new tab. Choose **Show in chat** to go to the original message. For photos and videos on phones, open the viewer and tap the speech bubble in the toolbar. On desktop, hover over the thumbnail. Closing the file list returns to your place in the chat.

## How it works

The browser sends the message and its files in one request. The server keeps each file in `persist/uploads/<attachmentId>/<name>`. It makes the name safe: it keeps only the base name and replaces characters that are not allowed.

The assistant sees the files read-only in `/app/uploads` on its machine. Each message shows the assistant a line `[file] /app/uploads/<attachmentId>/<name>` with the media type and the size. The assistant opens images with its `read` tool to see them. It can copy a file to another folder to change it.

The assistant attaches files with the `files` field of `add_message`: absolute paths on its machine, with the same limits as your files. It can show an attached image inside the text of the message (see [Chat](chat.md)). The server copies them into `persist/uploads/`. If one file fails, the whole message fails and the assistant can retry.

The server serves files at `/api/files/<attachmentId>` to signed-in users only. It detects PNG, JPEG, GIF and WebP images from the first bytes of the file and shows them inline. For other files, the media type comes from the browser or the file name. The server stores common aliases with one name, for example `audio/x-m4a` as `audio/mp4` and `audio/x-wav` as `audio/wav`. The server also sends these video and audio types inline with their media type: `video/mp4`, `video/webm`, `audio/mpeg`, `audio/mp4`, `audio/ogg`, `audio/wav` and `audio/webm`. All other files are downloads with the type `application/octet-stream`. With `?download=1`, the server sends every file as a download, also images, videos and audio.

The server answers HTTP range requests (`Range: bytes=…`) with `206 Partial Content`, so players can seek, and with `416` when the range starts at or after the end of the file, also for any range of an empty file. It ignores ranges with more than one part. The media viewer loads PDF files and text files with a request from the app (for a text file, a range request for the first part), so their download type does not matter. It shows text as text and never runs it as HTML. The PDF viewer runs in the app with its worker from the app's origin.

The chat shows images through thumbnails, so it loads fast on mobile. The server makes a WebP thumbnail of at most {{files.thumbnailMaxSide}} on the long side when a file is stored, and keeps it in `local/thumbnails/<attachmentId>.webp`. It applies the EXIF orientation, uses the first frame of an animated GIF or WebP, and stores the size of the original, so the chat keeps space for the image before it loads. For files sent before thumbnails existed, the server makes the thumbnail on the first request. When an image does not decode, or has more than {{files.thumbnailMaxPixels}} pixels, the server stores no thumbnail and sends the original instead. Thumbnails are served at `/api/files/<attachmentId>/thumbnail` to signed-in users only. The media viewer shows the thumbnail first, then the original.

When a message is stored, the server saves its `http` and `https` links in the `message_link` table: Markdown links, `<…>` autolinks and bare URLs, not links in code or math. The title of a link is its Markdown text when the text differs from the URL. Messages from before this feature get their links once, in batches, after the first start. File names and links have their own search indexes.

Chat files are never deleted automatically. They are backed up with `persist/`. Thumbnails are not backed up: the server makes them again after `local/` is deleted.

## Security

### What it protects against

- Uploaded HTML, SVG or scripts that run on the app's origin. Files that are not images or allowed video and audio types are always downloads, and every file response has `X-Content-Type-Options: nosniff` and a `sandbox` Content Security Policy. A file with a false video or audio type does not run as a page: the browser plays it as media or shows an error.
- A false media type from the browser or the name. Only files whose first bytes are a PNG, JPEG, GIF or WebP image show inline.
- File names that try to leave the upload folder.
- Changes to chat files by the assistant. `/app/uploads` is read-only.
- Access to files without a sign-in.
- Decompression bombs: images with more than {{files.thumbnailMaxPixels}} pixels get no thumbnail.

### What it does not protect against

- Malware in files. The app does not scan files, and the assistant can open them on its machine.
- Memory use on the server. The server holds a whole upload in memory while it receives it.
- Disk use. The app does not delete chat files.
- Formats that the chat and the model cannot show, such as HEIC photos from an iPhone or QuickTime videos.
- PDF features that need extra data files: some Asian fonts and some scanned images (JPEG 2000, JBIG2) can show wrong or empty in the PDF preview. Download the file to open it in another app.
