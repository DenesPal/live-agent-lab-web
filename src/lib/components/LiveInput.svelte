<script lang="ts">
	import FileTextIcon from '@lucide/svelte/icons/file-text';
	import PaperclipIcon from '@lucide/svelte/icons/paperclip';
	import SendIcon from '@lucide/svelte/icons/send';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '#lib/components/ui/button/index.ts';
	import { Textarea } from '#lib/components/ui/textarea/index.ts';
	import type { SendInputResult, UserInput } from '#lib/conversation/recorder.ts';
	import {
		browserFileDeps,
		FileError,
		fileKind,
		formatSize,
		kindLabel,
		isAttachable,
		MAX_ATTACHMENTS,
		TEXT_TOTAL_LIMIT,
		prepareFile,
		type FileDeps,
		type PreparedFile
	} from '#lib/files.ts';
	import {
		browserImageDeps,
		IMAGE_BUDGET,
		ImageError,
		prepareImage,
		type ImageDeps,
		type PreparedImage
	} from '#lib/images.ts';
	import { INPUT_TEXT_LIMIT } from '#lib/tools/user-input.ts';

	/**
	 * Type or paste text, URLs, logs, screenshots and files to the model during a live
	 * conversation (#117, #133). Enter sends, Shift+Enter starts a new line. Images and files
	 * (text, PDFs, anything else) wait here as previews and chips until Send, so several go in one
	 * message.
	 */
	let {
		onsend,
		disabled = false,
		budget = () => IMAGE_BUDGET,
		deps = browserImageDeps,
		fileDeps = browserFileDeps
	}: {
		onsend: (input: UserInput) => SendInputResult;
		disabled?: boolean;
		/** Longest data URL per image or non-text file the connection takes, asked when one is added. */
		budget?: () => number;
		/** Renders images; replaced in tests (jsdom has no canvas). */
		deps?: ImageDeps;
		/** Reads files; replaced in tests. */
		fileDeps?: FileDeps;
	} = $props();

	let text = $state('');
	let images = $state.raw<(PreparedImage & { order: number })[]>([]);
	let files = $state.raw<(PreparedFile & { order: number })[]>([]);
	/** Images and files still being prepared. */
	let preparing = $state(0);
	let error = $state<string | undefined>();
	let dragging = $state(false);
	let fileInput: HTMLInputElement | undefined = $state();
	let box: HTMLTextAreaElement | null = $state(null);
	let counter = 0;
	const uid = $props.id();
	const errorId = `${uid}-error`;

	const canSend = $derived(
		!disabled &&
			preparing === 0 &&
			(text.trim().length > 0 || images.length > 0 || files.length > 0)
	);

	const attachments = $derived(images.length + files.length);

	async function add(picked: readonly File[]) {
		error = undefined;
		let list = picked.filter(isAttachable);
		const refused = picked.length - list.length;
		if (refused > 0) {
			const first = picked.find((f) => !isAttachable(f))?.name || 'That file';
			error = `${refused === 1 ? first : `${refused} files`} ${refused === 1 ? 'looks' : 'look'} like secrets (.env, keys), so ${refused === 1 ? 'it' : 'they'} can't be sent.`;
		}
		const room = MAX_ATTACHMENTS - attachments - preparing;
		if (list.length > room) {
			error = `At most ${MAX_ATTACHMENTS} attachments in one message.`;
			list = list.slice(0, Math.max(0, room));
		}
		await Promise.all(
			list.map(async (file) => {
				preparing++;
				// Taken before reading, so attachments keep the order they were added in.
				const order = ++counter;
				const isFile = fileKind(file) !== undefined;
				try {
					if (isFile) {
						const prepared = await prepareFile(file, `file${order}`, fileDeps, budget());
						const used = files.reduce(
							(n, f) => n + (f.payload.kind === 'text' ? f.payload.text.length : 0),
							0
						);
						if (
							prepared.payload.kind === 'text' &&
							used + prepared.payload.text.length > TEXT_TOTAL_LIMIT
						) {
							throw new FileError(
								`${prepared.name} would take the text in this message over ${TEXT_TOTAL_LIMIT} characters. Send it in another message.`
							);
						}
						files = [...files, { ...prepared, order }].sort((a, b) => a.order - b.order);
					} else {
						const name = file.name || 'Pasted image';
						const image = await prepareImage(file, name, `img${order}`, deps, budget());
						images = [...images, { ...image, order }].sort((a, b) => a.order - b.order);
					}
				} catch (e) {
					error =
						e instanceof ImageError || e instanceof FileError
							? e.message
							: `Could not read that ${isFile ? 'file' : 'image'}.`;
				} finally {
					preparing--;
				}
			})
		);
	}

	function onpaste(e: ClipboardEvent) {
		// Text wins: Office apps put a picture of the copied text on the clipboard too.
		if (e.clipboardData?.getData('text/plain')) return;
		// Every file goes to `add`, which names the ones that can't be sent.
		const pasted = [...(e.clipboardData?.files ?? [])];
		if (pasted.length === 0) return;
		e.preventDefault();
		void add(pasted);
	}

	const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

	function ondrop(e: DragEvent) {
		dragging = false;
		if (!hasFiles(e)) return; // dropped text goes into the box as usual
		// Never let the browser open a dropped file: that would leave the live conversation.
		e.preventDefault();
		if (disabled) return;
		// Files that can't be sent are named in the error by `add`.
		void add([...(e.dataTransfer?.files ?? [])]);
	}

	function send() {
		if (!canSend) return;
		// Added before the connection said how large a message may be: it may not fit now.
		const limit = budget();
		const tooLarge =
			images.find((i) => i.dataUrl.length > limit) ??
			files.find((f) => f.payload.kind !== 'text' && f.payload.dataUrl.length > limit);
		if (tooLarge) {
			error = `${tooLarge.name} is too large for this connection. Remove it and add it again.`;
			return;
		}
		const result = onsend({
			text,
			images: images.map(({ name, thumb, dataUrl }) => ({ name, thumb, dataUrl })),
			files: files.map(({ name, size, kind, payload }) => ({ name, size, kind, payload }))
		});
		if (result.ok) {
			text = '';
			images = [];
			files = [];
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
	{#if attachments > 0 || preparing > 0}
		<ul class="mb-2 flex flex-wrap gap-2" aria-label="Attachments to send">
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
			{#each files as file (file.id)}
				<li
					class="bg-muted/60 relative flex h-16 max-w-56 min-w-32 items-center gap-2 rounded-md border px-2.5"
				>
					<FileTextIcon class="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
					<span class="min-w-0 text-sm">
						<span class="block truncate font-medium" title={file.name}>{file.name}</span>
						<span class="text-muted-foreground block text-xs">
							{kindLabel(file.kind)} · {formatSize(file.size)}
						</span>
					</span>
					<button
						type="button"
						class="bg-background hover:bg-accent focus-visible:ring-ring/50 absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border shadow-xs outline-none focus-visible:ring-[3px]"
						aria-label="Remove {file.name}"
						onclick={() => (files = files.filter((f) => f.id !== file.id))}
					>
						<XIcon class="size-3" aria-hidden="true" />
					</button>
				</li>
			{/each}
			{#if preparing > 0}
				<li class="text-muted-foreground flex h-16 items-center px-2 text-sm">
					<span role="status">
						Preparing {preparing === 1 ? 'an attachment' : `${preparing} attachments`}…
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
			placeholder="Type or paste text, screenshots or files…"
			class="max-h-40 min-h-10 resize-none"
		/>
		<input
			bind:this={fileInput}
			type="file"
			multiple
			class="hidden"
			tabindex="-1"
			aria-hidden="true"
			onchange={(e) => {
				void add([...(e.currentTarget.files ?? [])]);
				e.currentTarget.value = '';
			}}
		/>
		<Button
			variant="outline"
			size="icon"
			aria-label="Attach images or files"
			title="Attach images or files"
			{disabled}
			onclick={() => fileInput?.click()}
		>
			<PaperclipIcon aria-hidden="true" />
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
