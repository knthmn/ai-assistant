import { type Ref } from "react";

type MediaPlayerProps = {
  src: string;
  label: string;
  className?: string;
  onPointerDown?: (event: React.PointerEvent<HTMLMediaElement>) => void;
  onError?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLMediaElement>) => void;
};

export function VideoPlayer({
  src,
  label,
  ref,
  ...props
}: MediaPlayerProps & { ref?: Ref<HTMLVideoElement> }) {
  return (
    // eslint-disable-next-line jsx-a11y/media-has-caption
    <video
      ref={ref}
      src={src}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      {...props}
    />
  );
}

export function AudioPlayer({
  src,
  label,
  ref,
  ...props
}: MediaPlayerProps & { ref?: Ref<HTMLAudioElement> }) {
  return (
    // eslint-disable-next-line jsx-a11y/media-has-caption
    <audio
      ref={ref}
      src={src}
      controls
      preload="metadata"
      aria-label={label}
      {...props}
    />
  );
}
