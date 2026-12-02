// The real Mermaid parser, which needs a DOM, hence the jsdom project.
import { describe, expect, it } from 'vitest';
import {
	errorText,
	ERROR_LIMIT,
	MermaidSyntaxError,
	validateMermaid
} from '#lib/whiteboard/mermaid.ts';

describe('validateMermaid', () => {
	it('accepts valid diagrams', async () => {
		await expect(
			validateMermaid('flowchart TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C[Done]')
		).resolves.toBeUndefined();
		await expect(validateMermaid('sequenceDiagram\n  A->>B: Hello')).resolves.toBeUndefined();
	});

	it('throws the parser’s message for a syntax error', async () => {
		const error = await validateMermaid('flowchart TD\n  A[Start -->').catch((e: unknown) => e);
		expect(error).toBeInstanceOf(MermaidSyntaxError);
		expect((error as Error).message).toMatch(/Parse error/);
		expect((error as Error).message.length).toBeLessThanOrEqual(ERROR_LIMIT);
	});

	it('rejects text that is not a diagram', async () => {
		await expect(validateMermaid('hello there')).rejects.toBeInstanceOf(MermaidSyntaxError);
	});
});

describe('errorText', () => {
	it('trims, bounds and redacts', () => {
		expect(errorText(new Error('  bad  '))).toBe('bad');
		expect(errorText('x'.repeat(ERROR_LIMIT + 50))).toHaveLength(ERROR_LIMIT);
		expect(errorText(new Error('key sk-abcdefghijklmnopqrstuvwxyz123456'))).not.toContain(
			'abcdefghijklmnopqrstuvwxyz123456'
		);
	});
});
