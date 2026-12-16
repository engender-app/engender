<script lang="ts">
  /* The web's camera for an ordinary photo (webcamPhoto.svelte.ts). */
  import { m } from '#lib/paraglide/messages.js';
  import { settleWebcamPhoto, webcamPhoto } from '#lib/stores/webcamPhoto.svelte.ts';
  import ProgressCamera from './ProgressCamera.svelte';
  import { onMount } from 'svelte';

  /* Mounted already asked for, on first use: a sheet open on its first render
     would skip its rise, so it opens a frame after it mounts. */
  let mounted = $state(false);
  onMount(() => {
    requestAnimationFrame(() => (mounted = true));
  });
</script>

<ProgressCamera
  open={mounted && webcamPhoto.open}
  title={m.take_a_photo()}
  ghost={null}
  quick={{ onShot: (bytes) => settleWebcamPhoto(bytes), onFile: () => settleWebcamPhoto('file') }}
  onSave={async () => {}}
  onClose={() => settleWebcamPhoto(null)}
/>
