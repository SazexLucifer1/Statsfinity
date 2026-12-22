import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { UPLOAD_MAX_EDGE, shrinkImage } from './image-shrink';
import { ProfileService } from './profile.service';
import { supabase } from './supabase.client';

interface OldImage {
  bucket: 'avatars' | 'deck-art' | 'custom-commander-images';
  path: string;
  size: number;
  maxEdge: number;
}

/** Ab dieser Größe gilt eine Datei als "vor dem Verkleinern hochgeladen" (image-shrink.ts). */
const SOURCES: { bucket: OldImage['bucket']; maxEdge: number; minBytes: number }[] = [
  { bucket: 'avatars', maxEdge: UPLOAD_MAX_EDGE.avatar, minBytes: 200_000 },
  { bucket: 'deck-art', maxEdge: UPLOAD_MAX_EDGE.card, minBytes: 450_000 },
  { bucket: 'custom-commander-images', maxEdge: UPLOAD_MAX_EDGE.card, minBytes: 450_000 },
];

const PARALLEL = 4;

/**
 * Verkleinert schon hochgeladene EIGENE Bilder nachträglich (Wunsch des Users, 22.12.2026).
 * Läuft in der App statt in einem Skript, weil nur das eigene Konto in seine Ordner schreiben darf.
 *
 * Profil- und Kartenbilder werden unter derselben Adresse ersetzt, kein Deck muss geändert werden.
 * Im Bucket der eigenen Commander ist Überschreiben nicht erlaubt: neue Datei, Adresse umstellen
 * (ein Trigger zieht sie in die Decks nach), dann die alte löschen.
 */
@Injectable({ providedIn: 'root' })
export class ImageCleanupService {
  private readonly auth = inject(AuthService);
  private readonly profiles = inject(ProfileService);

  readonly canUse = computed(() => this.profiles.profile()?.isDeveloper === true);
  /** null = noch nicht nachgesehen. */
  readonly oldImages = signal<OldImage[] | null>(null);
  readonly totalMb = computed(() =>
    Math.round((this.oldImages() ?? []).reduce((sum, i) => sum + i.size, 0) / 1_000_000),
  );
  readonly running = signal(false);
  readonly done = signal(0);

  async load(): Promise<void> {
    const uid = this.auth.currentUser()?.id;
    if (!uid) return;
    const lists = await Promise.all(
      SOURCES.map(async ({ bucket, maxEdge, minBytes }) => {
        const { data } = await supabase.storage.from(bucket).list(uid, { limit: 1000 });
        return (data ?? [])
          .map((f) => ({
            bucket,
            maxEdge,
            path: `${uid}/${f.name}`,
            size: Number(f.metadata?.['size'] ?? 0),
          }))
          .filter((f) => f.size > minBytes);
      }),
    );
    this.oldImages.set(lists.flat());
  }

  /** Bricht ein Durchgang ab, macht der nächste mit dem Rest weiter. */
  async run(): Promise<{ shrunk: number; failed: number; savedMb: number }> {
    const queue = [...(this.oldImages() ?? [])];
    let shrunk = 0;
    let failed = 0;
    let saved = 0;
    this.running.set(true);
    this.done.set(0);
    const worker = async () => {
      for (let image = queue.shift(); image; image = queue.shift()) {
        try {
          const bytes = await this.shrinkOne(image);
          if (bytes > 0) {
            shrunk++;
            saved += bytes;
          }
          const finished = image;
          this.oldImages.update((list) => list?.filter((i) => i !== finished) ?? null);
        } catch (e) {
          console.error('Bild ließ sich nicht nachträglich verkleinern:', image.path, e);
          failed++;
        }
        this.done.update((n) => n + 1);
      }
    };
    try {
      await Promise.all(Array.from({ length: PARALLEL }, worker));
    } finally {
      this.running.set(false);
    }
    return { shrunk, failed, savedMb: Math.round(saved / 1_000_000) };
  }

  /** Gesparte Bytes, 0 = nichts zu tun (schon klein genug oder nicht benutzt). */
  private async shrinkOne({ bucket, path, maxEdge }: OldImage): Promise<number> {
    const storage = supabase.storage.from(bucket);
    const { data: blob, error } = await storage.download(path);
    if (error) throw error;
    const original = new File([blob], path.split('/').pop() ?? 'bild', { type: blob.type });
    const small = await shrinkImage(original, maxEdge);
    if (small === original) return 0;

    if (bucket === 'custom-commander-images') {
      if (!(await this.replaceCommanderImage(path, small))) return 0;
    } else {
      const { error: uploadError } = await storage.update(path, small, { contentType: small.type });
      if (uploadError) throw uploadError;
    }
    return original.size - small.size;
  }

  private async replaceCommanderImage(oldPath: string, image: File): Promise<boolean> {
    const storage = supabase.storage.from('custom-commander-images');
    const oldUrl = storage.getPublicUrl(oldPath).data.publicUrl;
    const { data: rows, error } = await supabase
      .from('custom_commanders')
      .select('id')
      .eq('image_url', oldUrl);
    if (error) throw error;
    if (!rows.length) return false;

    const newPath = `${oldPath.split('/')[0]}/${crypto.randomUUID()}.${image.name.split('.').pop()}`;
    const { error: uploadError } = await storage.upload(newPath, image, {
      contentType: image.type,
    });
    if (uploadError) throw uploadError;

    const { data: updated, error: updateError } = await supabase
      .from('custom_commanders')
      .update({ image_url: storage.getPublicUrl(newPath).data.publicUrl })
      .eq('image_url', oldUrl)
      .select('id');
    if (updateError || !updated?.length) {
      await storage.remove([newPath]);
      throw updateError ?? new Error('Commander-Bild durfte nicht geändert werden');
    }
    // Zeigt noch eine Karte auf das alte Bild, bleibt es liegen, statt dort zu verschwinden.
    const { count, error: countError } = await supabase
      .from('deck_cards')
      .select('id', { count: 'exact', head: true })
      .eq('image_url', oldUrl);
    if (!countError && count === 0) await storage.remove([oldPath]);
    return true;
  }
}
