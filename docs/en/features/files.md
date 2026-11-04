---
title: Files in the chat
description: How to send files to the assistant, how the assistant sends files back, the limits and how the app serves files. Read before you share files in the chat.
order: 3
---

# Files in the chat

You can attach files to your chat messages, and the assistant can attach files from its machine to its messages. The app keeps all chat files as part of the chat history.

## How to use it

Attach files to a message in the chat, drop them on the chat, or paste them. A message has at most {{files.perMessage}} files of at most {{files.maxSize}} each. The chat shows PNG, JPEG, GIF and WebP images in the message. Other files show as downloads.

Tap an image in the chat to open it in the media viewer. The viewer steps through the images of the same thread: swipe or use the arrow keys. Pinch, double-tap or press `+` and `-` to zoom. Pull down, press Esc or go back to close it. The toolbar has:

- **Download**: saves the file. In the Android app, the file goes to Downloads.
- **Share**: opens the system share sheet, when the device supports it.
- **Copy image**: copies the image to the clipboard, when the browser supports it.
- **Show in chat**: closes the viewer and shows the message with the file.
- **Open in new tab**: on desktop browsers only.
- **Info**: the name, size, type, date, sender and thread of the file.

To get a file from the assistant, ask for it. For example: "Send me the report as a PDF."

## How it works

The browser sends the message and its files in one request. The server keeps each file in `persist/uploads/<attachmentId>/<name>`. It makes the name safe: it keeps only the base name and replaces characters that are not allowed.

The assistant sees the files read-only in `/app/uploads` on its machine. Each message shows the assistant a line `[file] /app/uploads/<attachmentId>/<name>` with the media type and the size. The assistant opens images with its `read` tool to see them. It can copy a file to another folder to change it.

The assistant attaches files with the `files` field of `add_message`: absolute paths on its machine, with the same limits as your files. It can show an attached image inside the text of the message (see [Chat](chat.md)). The server copies them into `persist/uploads/`. If one file fails, the whole message fails and the assistant can retry.

The server serves files at `/api/files/<attachmentId>` to signed-in users only. It detects PNG, JPEG, GIF and WebP images from the first bytes of the file and shows only these inline. For other files, the media type comes from the browser or the file name, and the file is always a download. With `?download=1`, the server sends every file as a download, also images.

The chat shows images through thumbnails, so it loads fast on mobile. The server makes a WebP thumbnail of at most {{files.thumbnailMaxSide}} on the long side when a file is stored, and keeps it in `local/thumbnails/<attachmentId>.webp`. It applies the EXIF orientation, uses the first frame of an animated GIF or WebP, and stores the size of the original, so the chat keeps space for the image before it loads. For files sent before thumbnails existed, the server makes the thumbnail on the first request. When an image does not decode, or has more than {{files.thumbnailMaxPixels}} pixels, the server stores no thumbnail and sends the original instead. Thumbnails are served at `/api/files/<attachmentId>/thumbnail` to signed-in users only. The media viewer shows the thumbnail first, then the original.

Chat files are never deleted automatically. They are backed up with `persist/`. Thumbnails are not backed up: the server makes them again after `local/` is deleted.

## Security

### What it protects against

- Uploaded HTML, SVG or scripts that run on the app's origin. Files that are not images are always downloads, and every file response has `X-Content-Type-Options: nosniff` and a `sandbox` Content Security Policy.
- A false media type from the browser or the name. Only files whose first bytes are a PNG, JPEG, GIF or WebP image show inline.
- File names that try to leave the upload folder.
- Changes to chat files by the assistant. `/app/uploads` is read-only.
- Access to files without a sign-in.
- Decompression bombs: images with more than {{files.thumbnailMaxPixels}} pixels get no thumbnail.

### What it does not protect against

- Malware in files. The app does not scan files, and the assistant can open them on its machine.
- Memory use on the server. The server holds a whole upload in memory while it receives it.
- Disk use. The app does not delete chat files.
- Formats that the chat and the model cannot show, such as HEIC photos from an iPhone.
