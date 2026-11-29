// Gets a photo ready to upload: shrinks it on the phone, so a 6 MB camera photo becomes about 150 KB.
// Nothing leaves the phone until the organizer saves. No outside packages: the browser's own canvas does it.
// (createImageBitmap reads the file directly, so we never need a blob: address, which our security policy blocks.)

export const MAX_SIDE = 1400; // pixels on the longest side: sharp on a big screen, small to send
const QUALITY = 0.82;

export class ImageProblem extends Error {}

function readAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new ImageProblem("We could not read that file."));
    reader.readAsDataURL(blob);
  });
}

// file -> { contentType: "image/jpeg", data: <base64>, preview: <data address for an <img>> }
export async function prepareImage(file) {
  if (!file) throw new ImageProblem("Please choose a picture.");
  if (!/^image\/(jpeg|png|webp|heic|heif|gif|bmp)$/i.test(file.type)) throw new ImageProblem("Please choose a JPG, PNG or WebP picture.");
  if (file.size > 25 * 1024 * 1024) throw new ImageProblem("That file is very large. Please choose one under 25 MB.");
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageProblem("This browser could not open that picture. Try a JPG or PNG.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff"; // a transparent PNG becomes white, not black, as a JPEG
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  if (!blob) throw new ImageProblem("We could not prepare that picture.");
  const data = await readAsBase64(blob);
  return { contentType: "image/jpeg", data, preview: `data:image/jpeg;base64,${data}` };
}

// The little preview shown before saving. Built by hand, because the page's el() helper refuses data: addresses
// (a good rule for text that came from a stranger; this picture came from the organizer's own file just now).
export function previewImage(prepared, alt) {
  const img = document.createElement("img");
  img.src = prepared.preview;
  img.alt = alt;
  return img;
}
