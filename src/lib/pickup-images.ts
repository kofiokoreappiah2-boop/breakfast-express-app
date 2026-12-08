export const defaultApron = "/class-pickup-apron.webp";
export const pickupImageWidth = 640;
export const pickupImageHeight = 800;
export const maxPickupImageBytes = 1_000_000;

const imageOrigin = "https://einyornose.vercel.app";
const imageRoute = "/api/pickup-image/";
const imageFile = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:webp|jpg)$/;

export function pickupImageUrl(file: string) {
  return imageOrigin + imageRoute + file;
}

export function pickupImagePath(file: string) {
  return imageFile.test(file) ? "class-pickup/" + file : undefined;
}

export function storedPickupImagePath(url: string | null | undefined) {
  const prefix = imageOrigin + imageRoute;
  return url?.startsWith(prefix) ? pickupImagePath(url.slice(prefix.length)) : undefined;
}

export function displayPickupImage(url: string) {
  return storedPickupImagePath(url) ? new URL(url).pathname : url;
}
