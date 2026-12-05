import { Image as ImageIcon, X } from "lucide-react";
import type { ChangeEvent } from "react";
import { normalizeLanguageTag } from "@/lib/chapter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface MetadataPanelProps {
  bookTitle: string;
  authorName: string;
  language: string;
  coverPreview: string | null;
  hasUnavailableCover?: boolean;
  isCoverProcessing: boolean;
  onBookTitleChange: (value: string) => void;
  onAuthorNameChange: (value: string) => void;
  onLanguageChange: (value: string) => void;
  onCoverUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onRemoveCover: () => void;
}

export function MetadataPanel({
  bookTitle,
  authorName,
  language,
  coverPreview,
  hasUnavailableCover,
  isCoverProcessing,
  onBookTitleChange,
  onAuthorNameChange,
  onLanguageChange,
  onCoverUpload,
  onRemoveCover,
}: MetadataPanelProps) {
  return (
    <Card className="border-border shadow-lg bg-card">
      <CardHeader>
        <CardTitle className="font-serif text-xl">Book Metadata</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="book-title">Book Title</Label>
          <Input
            id="book-title"
            value={bookTitle}
            onChange={(event) => onBookTitleChange(event.target.value)}
            className="bg-input border-border font-serif font-bold"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="author-name">Author</Label>
          <Input
            id="author-name"
            value={authorName}
            onChange={(event) => onAuthorNameChange(event.target.value)}
            className="bg-input border-border"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="book-language">Book language</Label>
          <Input
            id="book-language"
            value={language}
            onChange={(event) => onLanguageChange(event.target.value)}
            placeholder="Automatic"
            maxLength={64}
            aria-invalid={Boolean(language.trim()) && !normalizeLanguageTag(language)}
            aria-describedby="book-language-help"
          />
          <p id="book-language-help" className="text-xs text-muted-foreground">
            {language.trim() && !normalizeLanguageTag(language)
              ? "Enter a language tag such as en, fr, or zh-Hant."
              : "Optional language tag. Automatic uses the first known chapter language, or English if unknown."}
          </p>
        </div>
        <div className="space-y-2 pt-2">
          <p className="text-sm font-medium leading-none">Cover Image</p>
          {coverPreview ? (
            <div className="flex w-32 flex-col gap-2 mx-auto">
              <img
                src={coverPreview}
                alt="Book Cover"
                className="aspect-[2/3] w-full rounded-lg border border-border object-cover shadow-sm"
              />
              <Button type="button" variant="destructive" size="sm" onClick={onRemoveCover} aria-label="Remove cover image">
                <X aria-hidden="true" /> Remove cover
              </Button>
            </div>
          ) : (
            <div className="relative">
              <input
                id="cover-image"
                type="file"
                accept="image/jpeg,image/png"
                onChange={onCoverUpload}
                className="peer sr-only"
              />
              <Label htmlFor="cover-image" className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border p-6 text-center text-muted-foreground transition-colors hover:bg-accent/5 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
                <ImageIcon className="h-8 w-8 opacity-70" aria-hidden="true" />
                <span className="text-sm">Upload JPEG or PNG cover</span>
              </Label>
            </div>
          )}
          {hasUnavailableCover && (
            <div className="space-y-2">
              <p role="status" className="text-sm text-muted-foreground">
                Your saved cover could not be opened. It stays in this draft and is omitted from exports.
                Reload to try again, upload a replacement, or remove it.
              </p>
              <Button type="button" variant="destructive" size="sm" onClick={onRemoveCover} aria-label="Remove saved cover image">
                <X aria-hidden="true" /> Remove saved cover
              </Button>
            </div>
          )}
          {isCoverProcessing && <p role="status" className="text-center text-xs text-muted-foreground">Checking cover image…</p>}
        </div>
      </CardContent>
    </Card>
  );
}
