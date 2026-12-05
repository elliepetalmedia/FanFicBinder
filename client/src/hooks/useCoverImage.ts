import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { CoverImageFormat } from "@/lib/coverImage";
import type { PersistedCover } from "@/lib/persistence/binderStore";

interface CoverImageError {
  title: string;
  description: string;
}

interface CoverImageState {
  coverImage: ArrayBuffer | null;
  coverPreview: string | null;
  coverMimeType: CoverImageFormat;
  coverMetadataStripped: boolean;
  isCoverProcessing: boolean;
  unavailableCover: PersistedCover | null;
  handleCoverUpload: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
  handleRemoveCover: () => void;
  restoreCoverImage: (data: ArrayBuffer, metadataStripped?: boolean, mimeType?: string) => Promise<"restored" | "invalid" | "superseded">;
}

async function readValidatedCover(file: Blob, signal: AbortSignal, alreadyMetadataStripped = false) {
  const {
    CoverImageError,
    createCoverSettings,
    decodeCoverImage,
    renderCoverImage,
  } = await import("@/lib/coverImage");
  const decoded = await decodeCoverImage(file, { signal });
  try {
    if (alreadyMetadataStripped) {
      const data = await file.arrayBuffer();
      if (signal.aborted) throw new CoverImageError("cancelled");
      return { data, mimeType: decoded.format, metadataStripped: true };
    }

    const settings = createCoverSettings(decoded, {
      aspect: "original",
      resolution: "high",
      fit: "fit",
      format: decoded.format,
      quality: 0.95,
      allowUpscaling: false,
    });
    const prepared = await renderCoverImage(decoded, settings, { signal });
    const data = await prepared.blob.arrayBuffer();
    if (signal.aborted) throw new CoverImageError("cancelled");
    return { data, mimeType: prepared.format, metadataStripped: true };
  } finally {
    decoded.close();
  }
}

export function useCoverImage(onError: (error: CoverImageError) => void): CoverImageState {
  const [coverImage, setCoverImage] = useState<ArrayBuffer | null>(null);
  const [unavailableCover, setUnavailableCover] = useState<PersistedCover | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [coverMimeType, setCoverMimeType] = useState<CoverImageFormat>("image/jpeg");
  const [coverMetadataStripped, setCoverMetadataStripped] = useState(false);
  const [isCoverProcessing, setIsCoverProcessing] = useState(false);
  const requestId = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  const hasUserChangedCover = useRef(false);

  useEffect(() => {
    return () => {
      if (coverPreview) URL.revokeObjectURL(coverPreview);
    };
  }, [coverPreview]);

  useEffect(() => () => {
    requestId.current += 1;
    activeController.current?.abort();
  }, []);

  const handleCoverUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    hasUserChangedCover.current = true;
    event.currentTarget.value = "";

    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    const currentRequest = ++requestId.current;
    setIsCoverProcessing(true);

    try {
      const cover = await readValidatedCover(file, controller.signal);
      if (currentRequest !== requestId.current || controller.signal.aborted) return;
      const previewUrl = URL.createObjectURL(new Blob([cover.data], { type: cover.mimeType }));
      setCoverImage(cover.data);
      setCoverMimeType(cover.mimeType);
      setCoverMetadataStripped(cover.metadataStripped);
      setCoverPreview(previewUrl);
      setUnavailableCover(null);
    } catch (error) {
      if (currentRequest !== requestId.current || controller.signal.aborted) return;
      const description = error instanceof Error && error.name === "CoverImageError"
        ? error.message
        : "The selected image could not be read. Choose a JPEG or PNG image and try again.";
      onError({ title: "Cover Image Could Not Be Used", description });
    } finally {
      if (currentRequest === requestId.current) {
        activeController.current = null;
        setIsCoverProcessing(false);
      }
    }
  };

  const handleRemoveCover = () => {
    hasUserChangedCover.current = true;
    requestId.current += 1;
    activeController.current?.abort();
    activeController.current = null;
    setIsCoverProcessing(false);
    setCoverPreview(null);
    setUnavailableCover(null);
    setCoverImage(null);
    setCoverMimeType("image/jpeg");
    setCoverMetadataStripped(false);
  };

  const restoreCoverImage = async (data: ArrayBuffer, metadataStripped = false, mimeType = "image/jpeg") => {
    if (hasUserChangedCover.current) return "superseded" as const;
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    const currentRequest = ++requestId.current;
    setIsCoverProcessing(true);

    try {
      const cover = await readValidatedCover(new Blob([data]), controller.signal, metadataStripped);
      if (currentRequest !== requestId.current || controller.signal.aborted) return "superseded" as const;
      const previewUrl = URL.createObjectURL(new Blob([cover.data], { type: cover.mimeType }));
      setCoverImage(cover.data);
      setCoverMimeType(cover.mimeType);
      setCoverMetadataStripped(cover.metadataStripped);
      setCoverPreview(previewUrl);
      setUnavailableCover(null);
      return "restored" as const;
    } catch {
      if (currentRequest !== requestId.current || controller.signal.aborted) return "superseded" as const;
      setUnavailableCover({ data, mimeType, ...(metadataStripped ? { metadataStripped: true } : {}) });
      return "invalid" as const;
    } finally {
      if (currentRequest === requestId.current) {
        activeController.current = null;
        setIsCoverProcessing(false);
      }
    }
  };

  return {
    coverImage,
    coverPreview,
    coverMimeType,
    coverMetadataStripped,
    isCoverProcessing,
    unavailableCover,
    handleCoverUpload,
    handleRemoveCover,
    restoreCoverImage,
  };
}