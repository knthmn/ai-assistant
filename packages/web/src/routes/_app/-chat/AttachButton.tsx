import { useLingui } from "@lingui/react/macro";
import { CameraIcon, FileUpIcon, PaperclipIcon } from "lucide-react";
import { type ChangeEvent, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  CameraDeniedError,
  isNativeCameraAvailable,
  takeNativePhoto,
} from "@/lib/camera";
import { useIsNativeApp } from "@/lib/nativeApp";

import type { Attachments } from "./useAttachments";
import { useMediaQuery } from "./useMediaQuery";

export function AttachButton({ attachments }: { attachments: Attachments }) {
  const { t } = useLingui();
  const nativeApp = useIsNativeApp();
  const coarsePointer = useMediaQuery("(pointer: coarse)");
  const nativeCamera = nativeApp && isNativeCameraAvailable();
  const webCamera = !nativeCamera && (nativeApp || coarsePointer);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  function addChosen(event: ChangeEvent<HTMLInputElement>) {
    attachments.add(Array.from(event.target.files ?? []));
    event.target.value = "";
  }

  function chooseFiles() {
    fileInputRef.current?.click();
  }

  async function takePhoto() {
    if (!nativeCamera) {
      cameraInputRef.current?.click();
      return;
    }
    let photo: File | undefined;
    try {
      photo = await takeNativePhoto();
    } catch (error) {
      if (error instanceof CameraDeniedError) {
        attachments.report(
          t`The app has no access to the camera. Allow camera access in the app settings.`,
          { appSettings: true },
        );
      } else {
        attachments.report(t`The photo could not be taken. Try again.`);
      }
      return;
    }
    if (photo !== undefined) attachments.add([photo]);
  }

  const buttonProps = {
    type: "button",
    variant: "secondary",
    size: "icon-lg",
    className: "pointer-coarse:size-11",
    "aria-label": t`Attach files`,
    children: <PaperclipIcon className="size-[1.125rem]" />,
  } as const;

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden
        className="hidden"
        onChange={addChosen}
      />
      {webCamera ? (
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          tabIndex={-1}
          aria-hidden
          className="hidden"
          onChange={addChosen}
        />
      ) : null}
      {nativeApp || coarsePointer ? (
        <Menu>
          <MenuTrigger render={<Button {...buttonProps} />} />
          <MenuPopup align="start">
            <MenuItem onClick={chooseFiles}>
              <FileUpIcon />
              {t`Upload file`}
            </MenuItem>
            <MenuItem onClick={() => void takePhoto()}>
              <CameraIcon />
              {t`Take photo`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : (
        <Button {...buttonProps} onClick={chooseFiles} />
      )}
    </>
  );
}
