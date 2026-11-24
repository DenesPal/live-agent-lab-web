<script lang="ts">
	import ImagePlusIcon from '@lucide/svelte/icons/image-plus';
	import SendIcon from '@lucide/svelte/icons/send';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import type { SendInputResult, UserInput } from '#lib/conversation/recorder.ts';
	import {
		browserImageDeps,
		IMAGE_BUDGET,
		ImageError,
		MAX_IMAGES,
		prepareImage,
		type ImageDeps,
		type PreparedImage
	} from '#lib/images.ts';
	import { INPUT_TEXT_LIMIT } from '#lib/tools/user-input.ts';

	/**
	 * Type or paste text, URLs, logs and screenshots to the model during a live conversation
	 * (#117). Enter sends, Shift+Enter starts a new line. Pasted images wait here as previews
	 * until Send, so several screenshots go in one message.
	 */
	let {
		onsend,
		disabled = false,
		budget = () => IMAGE_BUDGET,
		deps = browserImageDeps
	}: {
		onsend: (input: UserInput) => SendInputResult;
		disabled?: boolean;
		/** Longest data URL per image the connection takes, asked when an image is added. */
		budget?: () => number;
		/** Renders images; replaced in tests (jsdom has no canvas). */
		deps?: ImageDeps;
	} = $props();

	let text = $state('');
	let images = $state.raw<(PreparedImage & { order: number })[]>([]);
	/** Images still being scaled. */
	let preparing = $state(0);
	let error = $state<string | undefined>();
	let dragging = $state(false);
	let fileInput: HTMLInputElement | undefined = $state();
	let box: HTMLTextAreaElement | null = $state(null);
	let counter = 0;
	const uid = $props.id();
	const errorId = `${uid}-error`;

	const canSend = $derived(
		!disabled && preparing === 0 && (text.trim().length > 0 || images.length > 0)
	);

	async function add(files: readonly File[]) {
		error = undefined;
		const room = MAX_IMAGES - images.length - preparing;
		if (files.length > room) {
			error = `At most ${MAX_IMAGES} images in one message.`;
			files = files.slice(0, Math.max(0, room));
		}
		await Promise.all(
			files.map(async (file) => {
				preparing++;
				// Taken before decoding, so images keep the order they were added in.
				const order = ++counter;
				try {
					const name = file.name || 'Pasted image';
					const image = await prepareImage(file, name, `img${order}`, deps, budget());
					images = [...images, { ...image, order }].sort((a, b) => a.order - b.order);
				} catch (e) {
					error = e instanceof ImageError ? e.message : 'Could not read that image.';
				} finally {
					preparing--;
				}
			})
		);
	}

	const imageFiles = (list: FileList | null | undefined): File[] =>
		[...(list ?? [])].filter((f) => f.type.startsWith('image/'));

	function onpaste(e: ClipboardEvent) {
		// Text wins: Office apps put a picture of the copied text on the clipboard too.
		if (e.clipboardData?.getData('text/plain')) return;
		const files = imageFiles(e.clipboardData?.files);
		if (files.length === 0) return;
		e.preventDefault();
		void add(files);
	}

	const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

	function ondrop(e: DragEvent) {
		dragging = false;
		if (!hasFiles(e)) return; // dropped text goes into the box as usual
		// Never let the browser open a dropped file: that would leave the live conversation.
		e.preventDefault();
		if (disabled) return;
		const files = imageFiles(e.dataTransfer?.files);
		if (files.length === 0) {
			error = 'Only images can be sent.';
			return;
		}
		void add(files);
	}

	function send() {
		if (!canSend) return;
		// Added before the connection said how large a message may be: it may not fit now.
		const limit = budget();
		const tooLarge = images.find((i) => i.dataUrl.length > limit);
		if (tooLarge) {
			error = `${tooLarge.name} is too large for this connection. Remove it and add it again.`;
			return;
		}
		const result = onsend({
			text,
			images: images.map(({ name, thumb, dataUrl }) => ({ name, thumb, dataUrl }))
		});
		if (result.ok) {
			text = '';
			images = [];
			error = undefined;
			// The disabled Send button would otherwise drop focus to the page.
			box?.focus();
		} else {
			// Kept as typed, so nothing has to be pasted again.
			error = result.error;
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send();
		}
	}
</script>

<!-- A drop target only; the attach button is the keyboard route to the same thing. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class={[
		'live-input mb-3 rounded-lg border p-2 transition-colors',
		dragging && 'border-ring bg-accent/40'
	]}
	ondragover={(e) => {
		if (hasFiles(e)) {
			e.preventDefault();
			dragging = true;
		}
	}}
	ondragleave={(e) => {
		// Moving onto a child also fires dragleave; only leaving the box counts.
		if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
			dragging = false;
		}
	}}
	{ondrop}
>
	{#if images.length > 0 || preparing > 0}
		<ul class="mb-2 flex flex-wrap gap-2" aria-label="Images to send">
			{#each images as image (image.id)}
				<li class="relative">
					<img
						src={image.thumb}
						alt={image.name}
						class="h-16 max-w-32 rounded-md border object-cover"
					/>
					<button
						type="button"
						class="bg-background hover:bg-accent focus-visible:ring-ring/50 absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border shadow-xs outline-none focus-visible:ring-[3px]"
						aria-label="Remove {image.name}"
						onclick={() => (images = images.filter((i) => i.id !== image.id))}
					>
						<XIcon class="size-3" aria-hidden="true" />
					</button>
				</li>
			{/each}
			{#if preparing > 0}
				<li class="text-muted-foreground flex h-16 items-center px-2 text-sm">
					<span role="status">
						Preparing {preparing === 1 ? 'an image' : `${preparing} images`}…
					</span>
				</li>
			{/if}
		</ul>
	{/if}
	<div class="flex items-end gap-2">
		<Textarea
			bind:ref={box}
			bind:value={text}
			aria-invalid={error ? true : undefined}
			aria-describedby={error ? errorId : undefined}
			{onpaste}
			{onkeydown}
			{disabled}
			rows={1}
			maxlength={INPUT_TEXT_LIMIT}
			aria-label="Message to the model"
			placeholder="Type or paste text or screenshots…"
			class="max-h-40 min-h-10 resize-none"
		/>
		<input
			bind:this={fileInput}
			type="file"
			accept="image/*"
			multiple
			class="hidden"
			tabindex="-1"
			aria-hidden="true"
			onchange={(e) => {
				void add(imageFiles(e.currentTarget.files));
				e.currentTarget.value = '';
			}}
		/>
		<Button
			variant="outline"
			size="icon"
			aria-label="Attach images"
			title="Attach images"
			{disabled}
			onclick={() => fileInput?.click()}
		>
			<ImagePlusIcon aria-hidden="true" />
		</Button>
		<Button
			size="icon"
			aria-label="Send to the model"
			title="Send (Enter)"
			disabled={!canSend}
			onclick={send}
		>
			<SendIcon aria-hidden="true" />
		</Button>
	</div>
	{#if error}
		<p id={errorId} class="text-destructive mt-1.5 text-sm" role="alert">{error}</p>
	{/if}
</div>
