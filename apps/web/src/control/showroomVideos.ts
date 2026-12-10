/** Loads optional generated showroom video clips from `showroom/videos.json`. */

import type { Renderer, SceneVideo } from '@autovj/visuals';

export function normalizeVideoManifest(raw: unknown): Record<string, SceneVideo[]> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, SceneVideo[]> = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry === 'string' && entry.length > 0) {
      out[id] = [{ url: entry }];
    } else if (Array.isArray(entry)) {
      const list = entry.filter(
        (v): v is SceneVideo => Boolean(v && typeof v === 'object' && typeof (v as SceneVideo).url === 'string' && (v as SceneVideo).url.length > 0),
      );
      if (list.length > 0) out[id] = list;
    }
  }
  return out;
}

export async function loadShowroomVideos(renderer: Renderer): Promise<void> {
  try {
    const res = await fetch('showroom/videos.json');
    if (!res.ok) return;
    const data: unknown = await res.json();
    const videos = normalizeVideoManifest(data);
    if (Object.keys(videos).length > 0) renderer.setSceneVideos(videos);
  } catch {
    // Still image fallbacks remain active when the manifest is absent or unreachable.
  }
}
