import { useLayoutEffect, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import type { Tables } from "@/integrations/supabase/types";

const extensions: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
};

const businessPhotoFields = "id,business_id,user_id,url,media_type,caption";
type BusinessPhotoReceipt = Pick<Tables<"business_photos">, "id" | "business_id" | "user_id" | "url" | "media_type" | "caption">;

function confirmsBusinessPhoto(row: BusinessPhotoReceipt | null, submitted: BusinessPhotoReceipt) {
  return row?.id === submitted.id && row.business_id === submitted.business_id && row.user_id === submitted.user_id &&
    row.url === submitted.url && row.media_type === submitted.media_type && row.caption === submitted.caption;
}

interface BusinessMediaUploaderProps {
  businessId: string;
  userId: string;
  kind: "review" | "business";
  reviewId?: string;
  caption?: string;
  onUploaded?: (urls: string[]) => void;
}

function BusinessMediaUploader(props: BusinessMediaUploaderProps) {
  const key = JSON.stringify([props.userId, props.businessId, props.kind, props.reviewId]);
  return <ScopedMediaUploader key={key} {...props} />;
}

function ScopedMediaUploader({ businessId, userId, kind, reviewId, caption, onUploaded }: BusinessMediaUploaderProps) {
  const [uploading, setUploading] = useState(false);
  const active = useRef<{ inFlight: boolean } | null>(null);
  const { toast } = useToast();

  useLayoutEffect(() => {
    active.current = { inFlight: false };
    return () => { active.current = null; };
  }, []);

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const files = input.files;
    const scope = active.current;
    if (!scope || scope.inFlight || !files?.length) return;

    scope.inFlight = true;
    setUploading(true);
    const uploadedUrls: string[] = [];

    try {
      for (const file of Array.from(files)) {
        const ext = extensions[file.type];
        if (!ext) throw new Error("Format de média non pris en charge.");
        if (kind === "review" && !reviewId) throw new Error("Choisissez d’abord votre avis.");
        const folder = kind === "review" ? `review-photos/${reviewId}` : `customer-media/${userId}/${businessId}`;
        const id = crypto.randomUUID();
        const path = `${folder}/${id}.${ext}`;
        const { error: uploadError } = await supabase.storage.from("photos").upload(path, file);
        if (active.current !== scope) return;
        if (uploadError) throw uploadError;

        const { data } = supabase.storage.from("photos").getPublicUrl(path);

        if (kind === "review" && reviewId) {
          const { error } = await supabase.from("review_photos").insert({
            review_id: reviewId,
            user_id: userId,
            url: data.publicUrl,
            media_type: file.type.startsWith("video/") ? "video" : "photo",
          });
          if (error) throw error;
        }

        if (kind === "business") {
          const submitted = {
            id,
            caption: caption?.trim() || null,
            business_id: businessId,
            user_id: userId,
            url: data.publicUrl,
            media_type: file.type.startsWith("video/") ? "video" : "photo",
          };
          const table = supabase.from("business_photos");
          const { data: receipt, error } = await table.insert(submitted).select(businessPhotoFields).maybeSingle();
          if (active.current !== scope) return;
          if (error || !confirmsBusinessPhoto(receipt, submitted)) {
            // A lost response can follow a committed insert. Look up the same
            // upload before reporting success without replaying either write.
            const { data: recovered, error: readError } = await table.select(businessPhotoFields)
              .eq("id", id).eq("business_id", businessId).eq("user_id", userId).maybeSingle();
            if (active.current !== scope) return;
            if (readError || !confirmsBusinessPhoto(recovered, submitted)) {
              throw new Error("La publication du média n’a pas été confirmée. Vérifiez la galerie avant de réessayer.");
            }
          }
        }
        uploadedUrls.push(data.publicUrl);
      }

      // The original upload may finish after a change of listing or navigation.
      // It must not act on the new editor, even if it targets the same listing.
      if (active.current !== scope) return;
      onUploaded?.(uploadedUrls);
      if (active.current === scope) toast({ title: kind === "review" ? "Photos ajoutées" : "Photo publiée" });
    } catch (error) {
      if (active.current !== scope) return;
      toast({
        title: uploadedUrls.length ? `${uploadedUrls.length} média(s) publié(s) avant l’interruption` : "Erreur d’envoi",
        description: error instanceof Error ? error.message : "Impossible de téléverser le média.",
        variant: "destructive",
      });
    } finally {
      if (active.current === scope) {
        scope.inFlight = false;
        setUploading(false);
        input.value = "";
      }
    }
  };

  return (
    <Button variant="outline" size="sm" className="relative rounded-full">
      {uploading ? <Loader2 className="mr-1 animate-spin" /> : <Upload className="mr-1" />}
      Ajouter média
      <input type="file" multiple accept={Object.keys(extensions).join(",")} onChange={handleUpload} disabled={uploading} className="absolute inset-0 cursor-pointer opacity-0" />
    </Button>
  );
}

export default BusinessMediaUploader;
