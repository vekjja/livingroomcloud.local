import React, { useEffect, useRef } from "react";
import { Box } from "@mui/material";

// No film has more pictures a second that a small one would show.
const EVERY_MS = 1000 / 30;

/**
 * LivePicture shows the picture of a video that plays somewhere else on the
 * page, such as in a window that is put away. The video itself stays where it
 * is: one that is moved stops.
 * @param {Object} props
 * @param {React.RefObject<HTMLVideoElement>} props.videoRef
 */
export default function LivePicture({ videoRef }) {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const pen = canvas.getContext("2d", { alpha: false });
    let frame = 0;
    let last = 0;
    let shown = -1;
    const draw = (now) => {
      frame = requestAnimationFrame(draw);
      const video = videoRef.current;
      // Nothing is drawn while there is no room for the picture.
      const wide = canvas.clientWidth * Math.min(2, window.devicePixelRatio || 1);
      if (now - last < EVERY_MS || !wide || !video?.videoWidth || video.readyState < 2) return;
      const width = Math.round(Math.min(wide, video.videoWidth));
      const height = Math.round((width * video.videoHeight) / video.videoWidth);
      if (video.currentTime === shown && canvas.width === width) return;
      last = now;
      shown = video.currentTime;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      pen.drawImage(video, 0, 0, width, height);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [videoRef]);
  return <Box component="canvas" ref={canvasRef} width={0} height={0} sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />;
}
