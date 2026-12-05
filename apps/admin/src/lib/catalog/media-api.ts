import type {
  AdminProductMedia,
  AdminProductMediaListResponse,
  AdminProductMediaPickerItem,
  AdminProductMediaPickerResponse,
  AdminProductMediaResponse,
  ProductMediaMetadataRequest,
  ProductMediaPrimaryRequest,
  ProductMediaReorderRequest,
  ProductMediaUploadRequest,
  ProductMediaUploadResponse,
} from "@iranyaragh/contracts";
import { apiFetch, ApiNetworkError } from "@/lib/api/client";
import { getAccessToken } from "@/lib/auth/token-store";
import { createIdempotencyKey } from "./catalog-api";

const token = () => getAccessToken();
const root = (productId: string) =>
  `/catalog/admin/products/${productId}/media`;

export async function listProductMedia(
  productId: string,
  signal?: AbortSignal,
): Promise<AdminProductMedia[]> {
  const response = await apiFetch<AdminProductMediaListResponse["data"]>(
    root(productId),
    { token: token(), signal },
  );
  return response.data.items;
}

export async function listProductMediaPicker(
  productId: string,
  signal?: AbortSignal,
): Promise<AdminProductMediaPickerItem[]> {
  const response = await apiFetch<AdminProductMediaPickerResponse["data"]>(
    `${root(productId)}/picker`,
    { token: token(), signal },
  );
  return response.data.items;
}

export async function initiateMediaUpload(
  productId: string,
  input: ProductMediaUploadRequest,
  idempotencyKey = createIdempotencyKey("media-upload"),
) {
  const response = await apiFetch<ProductMediaUploadResponse["data"]>(
    `${root(productId)}/uploads`,
    {
      method: "POST",
      token: token(),
      body: input,
      headers: { "Idempotency-Key": idempotencyKey },
    },
  );
  return response.data.upload;
}

export function uploadMediaObject(
  upload: ProductMediaUploadResponse["data"]["upload"],
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(upload.method, upload.uploadUrl);
    request.timeout = 120000;
    request.addEventListener("timeout", () => reject(new ApiNetworkError("زمان ارسال تصویر به پایان رسید؛ دوباره تلاش کنید.")));
    for (const [name, value] of Object.entries(upload.requiredHeaders))
      request.setRequestHeader(name, value);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else
        reject(
          new ApiNetworkError("ارسال فایل به فضای ذخیره‌سازی ناموفق بود."),
        );
    });
    request.addEventListener("error", () =>
      reject(new ApiNetworkError("ارتباط با فضای ذخیره‌سازی برقرار نشد.")),
    );
    request.addEventListener("abort", () =>
      reject(new ApiNetworkError("ارسال فایل لغو شد.")),
    );
    const abort = () => request.abort();
    if (signal?.aborted) {
      reject(new ApiNetworkError("ارسال فایل لغو شد."));
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    request.addEventListener("loadend", () => signal?.removeEventListener("abort", abort));
    request.send(file);
  });
}

export async function confirmMediaUpload(
  productId: string,
  mediaId: string,
  idempotencyKey = createIdempotencyKey("media-confirm"),
): Promise<AdminProductMedia> {
  const response = await apiFetch<AdminProductMediaResponse["data"]>(
    `${root(productId)}/${mediaId}/confirm`,
    {
      method: "POST",
      token: token(),
      body: {},
      headers: { "Idempotency-Key": idempotencyKey },
    },
  );
  return response.data.media;
}

export async function updateMediaMetadata(
  productId: string,
  mediaId: string,
  input: ProductMediaMetadataRequest,
) {
  const response = await apiFetch<AdminProductMediaResponse["data"]>(
    `${root(productId)}/${mediaId}`,
    {
      method: "PATCH",
      token: token(),
      body: input,
      headers: { "Idempotency-Key": createIdempotencyKey("media-metadata") },
    },
  );
  return response.data.media;
}

export async function archiveMedia(
  productId: string,
  mediaId: string,
  expectedVersion: number,
) {
  await apiFetch<AdminProductMediaResponse["data"]>(
    `${root(productId)}/${mediaId}/archive`,
    {
      method: "POST",
      token: token(),
      body: { expectedVersion },
      headers: { "Idempotency-Key": createIdempotencyKey("media-archive") },
    },
  );
}

export async function reorderMedia(
  productId: string,
  input: ProductMediaReorderRequest,
) {
  const response = await apiFetch<AdminProductMediaListResponse["data"]>(
    `${root(productId)}/reorder`,
    {
      method: "POST",
      token: token(),
      body: input,
      headers: { "Idempotency-Key": createIdempotencyKey("media-order") },
    },
  );
  return response.data.items;
}

export async function setPrimaryMedia(
  productId: string,
  mediaId: string,
  input: ProductMediaPrimaryRequest,
) {
  const response = await apiFetch<AdminProductMediaListResponse["data"]>(
    `${root(productId)}/${mediaId}/primary`,
    {
      method: "POST",
      token: token(),
      body: input,
      headers: { "Idempotency-Key": createIdempotencyKey("media-primary") },
    },
  );
  return response.data.items;
}
