<script module lang="ts">
  /* Share one observer across photo tiles so one callback yields one
     state flush and one batched photoFiles.ts read. Per-tile callbacks
     can drain the queue between tiles.

     Find the first scrollable ancestor as the root and preload roughly
     a screenful beyond its edge. The implicit viewport root cannot
     extend its margin through an ancestor that clips. */
  const watchers = new Map<Element, (near: boolean) => void>();
  const observers = new Map<Element | null, { observer: IntersectionObserver; watching: number }>();

  function scrollRoot(target: Element): Element | null {
    for (let node = target.parentElement; node; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') return node;
    }
    // Nothing in between scrolls, so the viewport is the root.
    return null;
  }

  function watchViewport(target: Element, onChange: (near: boolean) => void): () => void {
    const root = scrollRoot(target);
    let entry = observers.get(root);
    if (!entry) {
      entry = {
        observer: new IntersectionObserver(
          (entries) => {
            for (const seen of entries) watchers.get(seen.target)?.(seen.isIntersecting);
          },
          { root, rootMargin: '400px' }
        ),
        watching: 0
      };
      observers.set(root, entry);
    }
    entry.watching += 1;
    watchers.set(target, onChange);
    entry.observer.observe(target);
    return () => {
      watchers.delete(target);
      entry.observer.unobserve(target);
      entry.watching -= 1;
      // Or a scroll container that has gone stays held for the rest of the
      // session by the observer that was watching inside it.
      if (entry.watching === 0) {
        entry.observer.disconnect();
        observers.delete(root);
      }
    };
  }
</script>

<script lang="ts">
  import { m } from '#lib/paraglide/messages.js';
  import Icon from './Icon.svelte';
  import type { Photo } from '#lib/data/types.ts';
  import { readPhoto, readThumbnail } from '#lib/stores/photoFiles.ts';

  /* Renders a stored photo's thumbnail, never the full file: the Progress
     grid draws dozens of these at 104px, and decoding a 2048px JPEG for
     each would be the whole point of storing thumbnails, missed
     (ADR-0008).

     The gradient underneath is what shows while the bytes load, and what
     stays if there are none - a photo with no stored file (the demo
     persona's), or one whose file the sweep reclaimed.

     `full` reads the stored photo itself instead, for the one place a photo
     is drawn wider than its 320px thumbnail: a milestone on its rail, at the
     text column's width. Still gated on coming near the screen. */
  let {
    photo,
    size = 72,
    label = '',
    bytes,
    full = false
  }: {
    /** `id` is optional because a draft the editor has not saved has none
        (types.ts: identity is minted on write, never in a screen). It only
        feeds the placeholder colour. */
    photo: Pick<Photo, 'fileName'> & { id?: string };
    size?: number;
    label?: string;
    /** Thumbnail bytes to draw instead of loading any: what the editors pass
        for a photo just picked, which has been normalized but has no stored
        file until the entry it belongs to is saved. */
    bytes?: Uint8Array;
    full?: boolean;
  } = $props();

  /* The file's name, compared by value. A live read hands every tile a fresh `photo`
     object whenever any column of any photograph changes (starring one), and an effect that
     read `photo.fileName` directly re-ran for all of them: each cleared its picture and read
     it again, so the whole grid blanked to its placeholder for a frame. */
  const storedName = $derived(photo.fileName);

  let url = $state<string | null>(null);
  let element = $state<HTMLElement | null>(null);
  let near = $state(false);

  /* A tile reads nothing until it comes near the screen, and lets its bytes go once it is
     well past. A grid of hundreds of photos otherwise reads and decodes every one of them
     on mount and holds a blob URL and a decoded thumbnail for each, so the screen costs
     what the journal holds instead of what is on it. */
  $effect(() => {
    const target = element;
    if (!target) return;
    // No observer means no way to tell: draw everything, as before.
    if (typeof IntersectionObserver === 'undefined') {
      near = true;
      return;
    }
    return watchViewport(target, (isNear) => {
      near = isNear;
    });
  });

  /* Loading bytes and holding an object URL is exactly the external
     resource an effect is for: the URL has to be revoked when this
     unmounts or the photo changes, or a scrolling list leaks one blob per
     tile. Scrolling far away runs the same teardown, which is what keeps
     a grid's memory to what is on screen rather than to what has been. */
  $effect(() => {
    const given = bytes;
    const fileName = storedName;
    const visible = near;
    url = null;
    // Given bytes are already in hand - a photo the editor just picked,
    // which has no stored file to read and nothing to gate.
    if (!given && !(fileName && visible)) return;

    let objectUrl: string | null = null;
    let stale = false;

    const thumbnail = given ? Promise.resolve(given) : full ? readPhoto(fileName!) : readThumbnail(fileName!);
    thumbnail.then(
      (loaded) => {
        if (stale || !loaded) return;
        objectUrl = URL.createObjectURL(new Blob([loaded as BlobPart], { type: 'image/jpeg' }));
        url = objectUrl;
      },
      // A file that was tampered with or written under another key throws
      // out of the store rather than reading as null. The placeholder is
      // already what this tile is showing, so there is nothing to do but
      // leave it up - and swallowing it here is what keeps that from
      // surfacing as an unhandled rejection.
      () => {}
    );

    return () => {
      stale = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  });

  /* A stable colour per photo, so the placeholder does not change shade between renders.
     Derived from the id rather than stored - it stands in for pixels nobody has loaded yet.
     Drafts have no id and all land on the same shade, which is what the editor showed
     before this and is only visible gives them real files. */
  const hue = $derived(
    [...(photo.id ?? '')].reduce((h, character) => (h * 31 + character.charCodeAt(0)) % 360, 7)
  );
</script>

<div
  bind:this={element}
  class="photo-thumb"
  style:width="{size}px"
  style:height="{size}px"
  style:background="linear-gradient(135deg, hsl({hue} 45% 72%), hsl({(hue + 40) % 360} 40% 55%))"
  role={url ? 'presentation' : 'img'}
  aria-label={url ? undefined : label ? m.photo_placeholder_labelled({ label }) : m.photo_placeholder()}
>
  {#if url}
    <img src={url} alt={label || m.photo_alt()} />
  {:else}
    <Icon name="image" size={Math.min(28, size / 2.5)} />
  {/if}
  {#if label}<span class="photo-label">{label}</span>{/if}
</div>
