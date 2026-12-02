import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-admin";
import {
  PRODUCT_IMAGE_BUCKET,
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_IMAGE_TYPES,
} from "@/lib/product-images";
import { prepareCatalogImage } from "@/lib/catalog-image-optimization";
import { preparedCatalogNames } from "@/lib/catalog-image-url";
import { createAdminClient } from "@/lib/supabase/admin";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function matchesFileSignature(bytes: Uint8Array, type: string) {
  if (type === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (type === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }

  if (type === "image/webp") {
    return (
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
    );
  }

  return false;
}

export async function POST(request: Request) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "Você precisa estar conectado como administrador." }, { status: 403 });
  }
  try {
    const formData = await request.formData();
    const image = formData.get("image");

    if (!(image instanceof File)) {
      return NextResponse.json(
        { error: "Selecione uma imagem." },
        { status: 400 },
      );
    }

    if (
      !PRODUCT_IMAGE_TYPES.includes(
        image.type as (typeof PRODUCT_IMAGE_TYPES)[number],
      )
    ) {
      return NextResponse.json(
        { error: "Use uma imagem PNG, JPG, JPEG ou WEBP." },
        { status: 400 },
      );
    }

    if (image.size === 0 || image.size > PRODUCT_IMAGE_MAX_BYTES) {
      return NextResponse.json(
        { error: "A imagem deve ter no máximo 5 MB." },
        { status: 400 },
      );
    }

    const bytes = new Uint8Array(await image.arrayBuffer());

    if (!matchesFileSignature(bytes, image.type)) {
      return NextResponse.json(
        { error: "O conteúdo do arquivo não corresponde a uma imagem válida." },
        { status: 400 },
      );
    }

    const bucket = createAdminClient().storage.from(PRODUCT_IMAGE_BUCKET);
    const uploadOptions = { cacheControl: "31536000", upsert: false };
    let path = `${randomUUID()}.${extensions[image.type]}`;
    let uploadedPreview: string | null = null;
    let content: { bytes: Uint8Array; mime: string } = { bytes, mime: image.type };
    if (formData.get("purpose") !== "campaign") {
      let prepared;
      try {
        prepared = await prepareCatalogImage(Buffer.from(bytes), image.type, formData.get("preserveOriginal") === "1");
      } catch {
        return NextResponse.json(
          { error: "Use uma imagem estática válida de até 20 megapixels em PNG, JPG ou WEBP." },
          { status: 400 },
        );
      }
      const names = preparedCatalogNames(randomUUID().replaceAll("-", ""), prepared.main.extension, Boolean(prepared.preview));
      if (prepared.preview && names.preview) {
        const { error } = await bucket.upload(names.preview, prepared.preview, { ...uploadOptions, contentType: "image/webp" });
        if (error) {
          // A main file published without the pair marker never asks for the thumbnail.
          path = preparedCatalogNames(randomUUID().replaceAll("-", ""), prepared.main.extension, false).main;
        } else {
          path = names.main;
          uploadedPreview = names.preview;
        }
      } else {
        path = names.main;
      }
      content = prepared.main;
    }

    let mainUploaded = false;
    try {
      const { error } = await bucket.upload(path, content.bytes, { ...uploadOptions, contentType: content.mime });
      if (error) {
        console.error("Erro ao enviar imagem de produto:", error.message);
        return NextResponse.json(
          { error: "Não foi possível enviar a imagem ao Supabase." },
          { status: 500 },
        );
      }
      mainUploaded = true;
    } finally {
      // Compensate only the preview created by this upload attempt.
      if (!mainUploaded && uploadedPreview) {
        try {
          const { error } = await bucket.remove([uploadedPreview]);
          if (error) throw error;
        } catch (error) {
          console.error("Erro ao remover miniatura após falha no envio:", uploadedPreview, error);
        }
      }
    }

    const { data } = bucket.getPublicUrl(path);

    return NextResponse.json({ url: data.publicUrl });
  } catch {
    return NextResponse.json(
      { error: "Não foi possível processar a imagem." },
      { status: 500 },
    );
  }
}
