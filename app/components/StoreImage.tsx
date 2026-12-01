"use client";
import Image, { type ImageProps } from "next/image";
import { useState } from "react";
import { CATALOG_PREVIEW_WIDTH, catalogDeliveryWidth, catalogImagePath, catalogPreviewFile } from "@/lib/catalog-image-url";

export default function StoreImage(props: ImageProps) {
  const [failed, setFailed] = useState<ImageProps["src"] | null>(null);
  const [failedPreview, setFailedPreview] = useState<ImageProps["src"] | null>(null);
  const src = failed === props.src ? "/images/products/placeholder.svg" : props.src;
  const file = typeof src === "string" ? catalogImagePath(src, process.env.NEXT_PUBLIC_SUPABASE_URL) : null;
  return (
    <Image
      {...props}
      alt={props.alt}
      src={src}
      loader={file ? ({ width }) => {
        const deliveryWidth = catalogDeliveryWidth(file, width, failedPreview === props.src);
        return `/api/catalog-image?file=${encodeURIComponent(file)}&w=${deliveryWidth}`;
      } : props.loader}
      onError={(event) => {
        if (
          file && catalogPreviewFile(file) && failedPreview !== props.src &&
          new URL(event.currentTarget.currentSrc || event.currentTarget.src).searchParams.get("w") === String(CATALOG_PREVIEW_WIDTH)
        ) {
          setFailedPreview(props.src);
          return;
        }
        setFailed(props.src);
        props.onError?.(event);
      }}
    />
  );
}
