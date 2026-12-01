"use client";
import Image from "next/image";
import { useRef, useState, type ChangeEvent } from "react";
export default function CampaignBannerUpload({
  defaultValue = "",
  onUploadingChange,
}: {
  defaultValue?: string;
  onUploadingChange?: (value: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(defaultValue);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function upload(file: File) {
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size === 0 ||
      file.size > 5 * 1024 * 1024
    ) {
      setError("Use PNG, JPG ou WEBP de até 5 MB.");
      return;
    }
    setLoading(true);
    onUploadingChange?.(true);
    setError("");
    try {
      const body = new FormData();
      body.append("image", file);
      body.set("purpose", "campaign");
      const response = await fetch("/api/admin/product-images", {
        method: "POST",
        body,
      });
      const data = await response.json();
      if (!response.ok || !data.url)
        throw new Error(data.error ?? "Falha no upload.");
      setUrl(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha no upload.");
    } finally {
      setLoading(false);
      onUploadingChange?.(false);
    }
  }
  function change(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void upload(file);
    e.target.value = "";
  }
  return (
    <div>
      <input type="hidden" name="banner_url" value={url} />
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={change}
      />
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={loading}
        className="w-full overflow-hidden rounded-2xl border border-dashed border-violet-400/30 bg-violet-500/[.04] p-4 text-left hover:border-violet-300 disabled:opacity-50"
      >
        {url ? (
          <span className="grid gap-3 sm:grid-cols-[180px_1fr]">
            <Image
              src={url}
              alt="Prévia do banner"
              width={360}
              height={224}
              sizes="180px"
              className="h-28 w-full rounded-xl object-cover"
            />
            <span className="self-center">
              <strong className="block">
                {loading ? "Enviando…" : "Banner selecionado"}
              </strong>
              <small className="mt-1 block text-zinc-500">
                Clique para trocar a imagem.
              </small>
            </span>
          </span>
        ) : (
          <span className="block py-5 text-center">
            <strong>
              {loading ? "Enviando…" : "Selecionar banner da campanha"}
            </strong>
            <small className="mt-1 block text-zinc-500">
              Opcional · PNG, JPG ou WEBP · até 5 MB
            </small>
          </span>
        )}
      </button>
      {url && (
        <button
          type="button"
          onClick={() => setUrl("")}
          className="mt-2 text-xs font-bold text-red-300"
        >
          Remover banner
        </button>
      )}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}
