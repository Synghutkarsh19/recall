import { Platform } from "react-native";

export function normalizeLocalFileUri(uriOrPath: string): string {
  const trimmed = uriOrPath.trim();
  if (
    trimmed.startsWith("file://") ||
    trimmed.startsWith("content://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("ph://")
  ) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return `file://${trimmed}`;
  }
  return trimmed;
}

/**
 * Uploads a local video file directly to a Convex storage upload URL.
 * Uses native `XMLHttpRequest` URI streaming on iOS/Android to avoid loading
 * large videos into memory via `fetch(uri).blob()`.
 */
export async function uploadVideoToConvexStorage({
  uploadUrl,
  fileUri,
  mimeType,
  webFile,
}: {
  uploadUrl: string;
  fileUri: string;
  mimeType: string;
  webFile?: File | Blob;
}): Promise<string> {
  if (Platform.OS === "web") {
    const body = webFile ?? (await (await fetch(fileUri)).blob());
    const uploadResponse = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Type": mimeType,
      },
      body,
    });

    if (!uploadResponse.ok) {
      const errorText = await uploadResponse.text().catch(() => "");
      throw new Error(
        `Video upload failed (HTTP ${uploadResponse.status}${errorText ? `: ${errorText}` : ""}).`
      );
    }

    const json = (await uploadResponse.json()) as { storageId?: string };
    if (!json.storageId) {
      throw new Error("Storage upload succeeded but did not return a storageId.");
    }
    return json.storageId;
  }

  const normalizedUri = normalizeLocalFileUri(fileUri);

  return await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);
    xhr.timeout = 120000;
    xhr.setRequestHeader("Content-Type", mimeType || "video/mp4");

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText || "{}") as {
            storageId?: string;
          };
          if (!parsed.storageId) {
            reject(
              new Error(
                "Storage upload succeeded but did not return a storageId."
              )
            );
            return;
          }
          resolve(parsed.storageId);
        } catch {
          reject(new Error("Invalid response from storage upload."));
        }
      } else {
        const detail = xhr.responseText?.trim();
        reject(
          new Error(
            `Video upload failed (HTTP ${xhr.status}${detail ? `: ${detail}` : ""}).`
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          "Could not upload video file from device. Check your network connection and file access."
        )
      );
    };

    xhr.ontimeout = () => {
      reject(
        new Error(
          "Video upload timed out (limit is 2 minutes). Try a shorter or smaller clip."
        )
      );
    };

    xhr.send({ uri: normalizedUri } as unknown as XMLHttpRequestBodyInit);
  });
}

export interface LocalMediaUploadAsset {
  uri: string;
  mimeType?: string;
  webFile?: File | Blob;
}

/**
 * Uploads one or more local videos or slide images in order, returning their
 * Convex storage IDs and normalized MIME types.
 */
export async function uploadMediaAssetsToConvexStorage({
  assets,
  generateUploadUrl,
}: {
  assets: LocalMediaUploadAsset[];
  generateUploadUrl: () => Promise<string>;
}): Promise<{ storageId: string; mimeType: string }[]> {
  const uploaded: { storageId: string; mimeType: string }[] = [];
  for (const asset of assets) {
    const mimeType = asset.mimeType || "video/mp4";
    const uploadUrl = await generateUploadUrl();
    const storageId = await uploadVideoToConvexStorage({
      uploadUrl,
      fileUri: asset.uri,
      mimeType,
      webFile: asset.webFile,
    });
    uploaded.push({ storageId, mimeType });
  }
  return uploaded;
}
