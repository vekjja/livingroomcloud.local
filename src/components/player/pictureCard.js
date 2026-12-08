// A card with what plays, in the browser's picture-in-picture window: the
// cover, the name, and how far it is. That window stays on top of everything
// on the computer, and shows a video and nothing else. So the card is drawn
// into one. The buttons on it are the browser's, which press what the page
// told it about media keys.
//
// There is a newer kind of window that takes buttons of our own. Browsers only
// give it to a page that came over HTTPS, and the device is at home without.

/** Whether this browser has such a window for a page to use. */
export const canPopOut = typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);

const WIDTH = 720;
const HEIGHT = 300;
const ROOM = 36;

// The words of `text` in at most `most` lines of `width`. What is left over
// ends in dots.
function inLines(pen, text, width, most) {
  const lines = [];
  let line = "";
  const fits = (words) => pen.measureText(words).width <= width;
  const cut = (words) => {
    let short = words;
    while (short && !fits(`${short}…`)) short = short.slice(0, -1);
    return `${short.trimEnd()}…`;
  };
  const words = String(text || "").split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i += 1) {
    const more = line ? `${line} ${words[i]}` : words[i];
    if (fits(more)) line = more;
    else if (lines.length === most - 1 || !line) return [...lines, cut(line ? [line, ...words.slice(i)].join(" ") : words.slice(i).join(" "))];
    else {
      lines.push(line);
      line = words[i];
    }
  }
  return line ? [...lines, line] : lines;
}

/**
 * openCard opens the window, which the browser only does for somebody who
 * just pressed something. It answers with { draw, close }.
 * @param {() => void} onClosed - Somebody closed it, or went back to the page.
 */
export async function openCard(onClosed) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const pen = canvas.getContext("2d", { alpha: false });
  const font = getComputedStyle(document.body).fontFamily || "sans-serif";

  const draw = ({ title, subtitle, share, picture, accent }) => {
    pen.fillStyle = "#17191b";
    pen.fillRect(0, 0, WIDTH, HEIGHT);
    let left = ROOM;
    if (picture?.naturalWidth) {
      // As tall as the card: a cover is square, and a poster narrower.
      const wide = Math.min(HEIGHT, Math.round((HEIGHT * picture.naturalWidth) / picture.naturalHeight));
      const part = Math.min(picture.naturalWidth, (picture.naturalHeight * wide) / HEIGHT);
      pen.drawImage(picture, (picture.naturalWidth - part) / 2, 0, part, picture.naturalHeight, 0, 0, wide, HEIGHT);
      left += wide;
    }
    const width = WIDTH - left - ROOM;
    pen.textBaseline = "top";
    pen.font = `700 38px ${font}`;
    const name = inLines(pen, title, width, 2);
    let top = (HEIGHT - 46 * name.length - (subtitle ? 40 : 0)) / 2 - 12;
    pen.fillStyle = "#fff";
    name.forEach((line) => {
      pen.fillText(line, left, top);
      top += 46;
    });
    pen.font = `400 26px ${font}`;
    pen.fillStyle = "rgba(255, 255, 255, 0.65)";
    if (subtitle) pen.fillText(inLines(pen, subtitle, width, 1)[0], left, top + 8);
    pen.fillStyle = "rgba(255, 255, 255, 0.2)";
    pen.fillRect(left, HEIGHT - ROOM - 6, width, 6);
    pen.fillStyle = accent;
    pen.fillRect(left, HEIGHT - ROOM - 6, width * Math.max(0, Math.min(1, share || 0)), 6);
  };

  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = canvas.captureStream();
  const close = () => {
    video.removeEventListener("leavepictureinpicture", onClosed);
    if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
    video.srcObject.getTracks().forEach((track) => track.stop());
  };
  try {
    // The window is as wide as the video, which has no size until something
    // was drawn.
    draw({ accent: "#fff" });
    await video.play();
    await video.requestPictureInPicture();
  } catch (err) {
    close();
    throw err;
  }
  video.addEventListener("leavepictureinpicture", onClosed);
  return { draw, close };
}
