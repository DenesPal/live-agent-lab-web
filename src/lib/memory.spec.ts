import { describe, expect, it } from 'vitest';
import {
	appendNote,
	estimateTokens,
	MEMORY_TOKEN_BUDGET,
	mergeMemory,
	overBudget
} from '#lib/memory.ts';

describe('estimateTokens', () => {
	it('is zero for blank text and about chars/4 otherwise', () => {
		expect(estimateTokens('  ')).toBe(0);
		expect(estimateTokens('abcd')).toBe(1);
		expect(estimateTokens('abcde')).toBe(2);
	});
});

describe('overBudget', () => {
	it('sums all documents', () => {
		const half = 'x'.repeat(MEMORY_TOKEN_BUDGET * 2);
		expect(overBudget(half, half)).toBe(false);
		expect(overBudget(half, half, 'more')).toBe(true);
	});
});

describe('appendNote', () => {
	it('appends a bullet on its own line', () => {
		expect(appendNote('', 'we use SvelteKit')).toBe('- we use SvelteKit\n');
		expect(appendNote('# Notes\n- a\n\n', 'b')).toBe('# Notes\n- a\n- b\n');
		expect(appendNote('x', '- already a bullet')).toBe('x\n- already a bullet\n');
	});
	it('flattens newlines and ignores blank notes', () => {
		expect(appendNote('', 'one\n two')).toBe('- one two\n');
		expect(appendNote('keep', '   ')).toBe('keep');
	});
});

describe('mergeMemory', () => {
	const base = '- a\n- b\n- c\n- d\n';

	it('applies the rewrite when nobody else changed the document', () => {
		expect(mergeMemory(base, base, '- a\n- B\n- d\n- e\n')).toBe('- a\n- B\n- d\n- e\n');
		expect(mergeMemory('', '', '- x\n')).toBe('- x\n');
		expect(mergeMemory('', '', '')).toBe('');
	});

	it('keeps the current document when the rewrite changed nothing', () => {
		expect(mergeMemory(base, '- a\n- b2\n- d\n', base)).toBe('- a\n- b2\n- d\n');
	});

	it('keeps lines added meanwhile, after the rewrite at the same spot', () => {
		expect(mergeMemory('- a\n', '- a\n- b\n', '- a\n- c\n')).toBe('- a\n- c\n- b\n');
		expect(mergeMemory('- a\n', '- a\n', '- c\n')).toBe('- c\n');
	});

	it('keeps a line edited meanwhile and applies the rewrite elsewhere', () => {
		expect(mergeMemory(base, '- a\n- b edited\n- c\n- d\n', '- a\n- b\n- c\n- D\n- e\n')).toBe(
			'- a\n- b edited\n- c\n- D\n- e\n'
		);
	});

	it('keeps a line deleted meanwhile deleted', () => {
		expect(mergeMemory(base, '- a\n- c\n- d\n', '- a\n- b\n- c\n- d\n- e\n')).toBe(
			'- a\n- c\n- d\n- e\n'
		);
	});

	it('prefers the edit made meanwhile when both changed the same line', () => {
		const doc = '- team of two\n- launch on Friday\n- uses SvelteKit\n';
		const edited = '- team of two\n- launch on Monday\n- uses SvelteKit\n';
		// The rewrite only reworded the line: the edit wins.
		expect(mergeMemory(doc, edited, '- team of two\n- launch: Friday\n- uses SvelteKit\n')).toBe(
			edited
		);
		// The rewording brings back the Friday the edit removed: it contradicts the edit, which wins.
		expect(
			mergeMemory(doc, edited, '- team of two\n- launch on Friday at 5pm\n- uses SvelteKit\n')
		).toBe(edited);
		// Deleted meanwhile, reworded by the rewrite: stays deleted.
		expect(
			mergeMemory(
				doc,
				'- team of two\n- uses SvelteKit\n',
				'- team of two\n- launch on Friday at 5pm\n- uses SvelteKit\n'
			)
		).toBe('- team of two\n- uses SvelteKit\n');
	});

	it('keeps a new line from the rewrite next to a line edited meanwhile', () => {
		expect(mergeMemory(base, '- a\n- b mine\n- c\n- d\n', '- a\n- b\n- new\n- c\n- d\n')).toBe(
			'- a\n- b mine\n- new\n- c\n- d\n'
		);
	});

	it('applies deletions from the rewrite to lines nobody touched', () => {
		expect(mergeMemory(base, '- a\n- b\n- c\n- d\n- late\n', '- a\n- d\n')).toBe(
			'- a\n- d\n- late\n'
		);
	});

	it('adds a line both writers added only once', () => {
		expect(mergeMemory('- a\n', '- a\n- friday\n', '- friday\n- a\n')).toBe('- a\n- friday\n');
	});

	it('keeps blank lines and headings in place', () => {
		const doc = '# Team\n\n- two people\n\n# Stack\n\n- SvelteKit\n';
		expect(mergeMemory(doc, doc.replace('two people', 'three people'), `${doc}- IndexedDB\n`)).toBe(
			'# Team\n\n- three people\n\n# Stack\n\n- SvelteKit\n- IndexedDB\n'
		);
	});

	it('does not bring back a line edited meanwhile when the rewrite moved it', () => {
		expect(mergeMemory(base, '- a\n- b\n- C\n- d\n', '- c\n- a\n- b\n- d\n')).toBe(
			'- a\n- b\n- C\n- d\n'
		);
	});

	it('keeps a moved line once when its old spot was changed meanwhile', () => {
		const b6 = '- b0\n- b1\n- b2\n- b3\n- b4\n- b5\n';
		const out = mergeMemory(
			b6,
			'- e120\n- b2\n- b3\n- b4\n- b5\n',
			'- b2\n- b0\n- b3\n- e121\n- b5\n'
		);
		expect(out.split('\n').filter((l) => l === '- b2')).toHaveLength(1);
		expect(out).toContain('- e120');
		expect(out).toContain('- e121');
		expect(out).not.toContain('- b0');
		expect(out).not.toContain('- b1');
	});

	it('keeps new lines and nearby rewordings when one line in the block was edited meanwhile', () => {
		const five = '- a\n- b\n- c\n- d\n- e\n';
		expect(
			mergeMemory(five, '- a\n- b\n- C2\n- d\n- e\n', '- a\n- B\n- C\n- D\n- new fact\n- e\n')
		).toBe('- a\n- B\n- C2\n- D\n- new fact\n- e\n');
	});

	it('does not bring back a line deleted meanwhile when the rewrite moved it', () => {
		expect(mergeMemory(base, '- a\n- c\n- d\n', '- b\n- a\n- c\n- d\n')).toBe('- a\n- c\n- d\n');
	});

	it('applies a rewording of an untouched line next to a line edited meanwhile', () => {
		const doc = '- a\n- launch on Friday\n- uses SvelteKit\n';
		const edited = '- a\n- launch on Monday\n- uses SvelteKit\n';
		expect(mergeMemory(doc, edited, '- a\n- launch: Friday\n- uses SvelteKit 5\n')).toBe(
			'- a\n- launch on Monday\n- uses SvelteKit 5\n'
		);
		expect(mergeMemory(doc, edited, '- a\n- launch: Friday\n- new\n- uses SvelteKit\n')).toBe(
			'- a\n- launch on Monday\n- new\n- uses SvelteKit\n'
		);
	});

	it('keeps every fact when the rewrite reshapes a stretch edited meanwhile', () => {
		// A new bullet before a line edited meanwhile: the new bullet stays, the rewording goes.
		expect(
			mergeMemory(
				'- launch on Friday\n- y\n',
				'- launch on Monday\n- y\n',
				'- w new\n- launch: Friday\n- y\n'
			)
		).toBe('- launch on Monday\n- w new\n- y\n');
		// The rewrite deleted a line and reworded the next: the rewording applies, the deletion doesn't.
		expect(mergeMemory('- x\n- y\n- z\n', '- X mine\n- y\n- z\n', '- y reworded\n- z\n')).toBe(
			'- X mine\n- y reworded\n- z\n'
		);
		// Two bullets merged into one: both originals stay, the merged line is added.
		expect(mergeMemory('- b\n- c\n- d\n', '- b mine\n- c\n- d\n', '- b and c\n- d\n')).toBe(
			'- b mine\n- c\n- b and c\n- d\n'
		);
		// The whole document reworded plus a new bullet: one line edited meanwhile keeps its edit.
		expect(
			mergeMemory(
				'- x one\n- y two\n- z three\n',
				'- x one\n- y mine\n- z three\n',
				'- w\n- x one!\n- y two!\n- z three!\n'
			)
		).toBe('- x one!\n- y mine\n- z three!\n- w\n');
	});

	it('keeps an untouched line the rewrite moved when a similar line was changed meanwhile', () => {
		const doc = '- Anna owns the frontend\n- launch on Friday\n- Ben owns the frontend\n';
		expect(
			mergeMemory(
				doc,
				'- launch on Friday\n- Ben owns the frontend\n',
				'- Ben owns the frontend\n- Anna owns the frontend now\n- launch on Friday\n'
			)
		).toBe('- Ben owns the frontend\n- launch on Friday\n');
		expect(
			mergeMemory(
				'- meeting on Monday\n- budget 5k\n- demo on Monday\n',
				'- meeting on Tuesday\n- budget 5k\n- demo on Monday\n',
				'- demo on Monday\n- meeting on Monday 10am\n- budget 5k\n'
			).split('\n')
		).toContain('- demo on Monday');
	});

	it('keeps a line the rewrite folded into a rewording of a line edited meanwhile', () => {
		// The rewording goes with its new fact ("QA")...
		expect(
			mergeMemory(
				'- a\n- Anna owns release\n- c\n',
				'- a\n- Anna owns release (backup Ben)\n- c\n',
				'- a\n- Anna owns release and QA\n- c\n'
			)
		).toBe('- a\n- Anna owns release (backup Ben)\n- c\n');
		// ...but a line already in memory that it absorbed stays.
		expect(
			mergeMemory(
				'## Stack\n- deploys to Netlify\n- uses SvelteKit\n## Notes\n- static only\n',
				'## Stack\n- deploys to Netlify via CLI\n- uses SvelteKit\n## Notes\n- static only\n',
				'## Stack\n- deploys to Netlify, static only\n- uses SvelteKit\n'
			)
		).toBe('## Stack\n- deploys to Netlify via CLI\n- uses SvelteKit\n- static only\n');
		expect(
			mergeMemory(
				'- Uses Redis\n- a\n- Uses Postgres 14\n',
				'- Uses Redis 7\n- a\n- Uses Postgres 14\n',
				'- Uses Redis and Postgres 16\n- a\n'
			)
		).toBe('- Uses Redis 7\n- a\n- Uses Postgres 14\n');
		expect(
			mergeMemory(
				'- Stack: Svelte\n- a\n- Postgres\n',
				'- Stack: Svelte 5\n- a\n- Postgres\n',
				'- Stack: Svelte, Postgres\n- a\n'
			)
		).toBe('- Stack: Svelte 5\n- a\n- Postgres\n');
		// A line the rewrite deleted that the dropped rewording didn't absorb stays deleted.
		expect(
			mergeMemory(
				'- Deploy on Friday\n- a\n- Friday deploy\n- Deploy checklist in wiki\n',
				'- Deploy on Friday after QA\n- a\n- Friday deploy\n- Deploy checklist in wiki\n',
				'- Deploy on Friday at 5pm\n- a\n'
			)
		).toBe('- Deploy on Friday after QA\n- a\n');
	});

	it('keeps a folded line unless another rewrite line holds all of it, or the rewrite kept a copy', () => {
		// "staging uses Redis" shares words with the folded production line but doesn't carry it.
		expect(
			mergeMemory(
				'- deploys via CLI\n- nightly backups\n- production uses Redis\n',
				'- deploys via dashboard\n- nightly backups\n- production uses Redis\n',
				'- deploys via CLI; production uses Redis\n- nightly backups\n- staging uses Redis\n'
			)
		).toBe(
			'- deploys via dashboard\n- nightly backups\n- production uses Redis\n- staging uses Redis\n'
		);
		// The rewrite kept the Cache copy and folded the Database copy: the Database copy stays.
		expect(
			mergeMemory(
				'## Database\n- deploy with Terraform\n- Private subnet only\n## Cache\n- Private subnet only\n',
				'## Database\n- deploy with Pulumi\n- Private subnet only\n## Cache\n- Private subnet only\n',
				'## Database\n- deploy with Terraform, private subnet only\n## Cache\n- Private subnet only\n'
			)
		).toBe(
			'## Database\n- deploy with Pulumi\n- Private subnet only\n## Cache\n- Private subnet only\n'
		);
	});

	it('splits a rewrite insertion at its new section after lines added meanwhile', () => {
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n- a2\n', '## A\n- a1\n- a3\n## B\n- b1\n')
		).toBe('## A\n- a1\n- a3\n- a2\n## B\n- b1\n');
	});

	it('keeps a subsection added meanwhile in its parent section, before a new section (#60)', () => {
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n### Notes\n- a2\n', '## A\n- a1\n- a3\n## B\n- b1\n')
		).toBe('## A\n- a1\n- a3\n### Notes\n- a2\n## B\n- b1\n');
		// A new subsection from the rewrite also goes after a deeper one added meanwhile.
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n#### Deep\n- d\n', '## A\n- a1\n### B\n- b1\n')
		).toBe('## A\n- a1\n#### Deep\n- d\n### B\n- b1\n');
		// Sections of the same level, or a higher one added meanwhile: the rewrite's come first.
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n## C\n- c1\n', '## A\n- a1\n- a3\n## B\n- b1\n')
		).toBe('## A\n- a1\n- a3\n## B\n- b1\n## C\n- c1\n');
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n# Top\n- t\n', '## A\n- a1\n## B\n- b1\n')
		).toBe('## A\n- a1\n## B\n- b1\n# Top\n- t\n');
	});

	it('puts a new section between lines added meanwhile that continue the section and a later section', () => {
		// The other writer's own new section at the same level goes after the rewrite's.
		expect(
			mergeMemory(
				'## A\n- a1\n',
				'## A\n- a1\n#### Deep\n- d\n### C\n- c\n',
				'## A\n- a1\n### B\n- b1\n'
			)
		).toBe('## A\n- a1\n#### Deep\n- d\n### B\n- b1\n### C\n- c\n');
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n- a2\n## C\n- c\n', '## A\n- a1\n## B\n- b1\n')
		).toBe('## A\n- a1\n- a2\n## B\n- b1\n## C\n- c\n');
		// A subsection added meanwhile stays above a higher section the rewrite starts later on.
		expect(
			mergeMemory(
				'## A\n- a1\n',
				'## A\n- a1\n- a2\n### C\n- c\n',
				'## A\n- a1\n### B\n- b\n## D\n- d\n'
			)
		).toBe('## A\n- a1\n- a2\n### C\n- c\n### B\n- b\n## D\n- d\n');
		// The same when the subsection added meanwhile has the level of the rewrite's first heading.
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n### C\n- c\n', '## A\n- a1\n### B\n- b\n## D\n- d\n')
		).toBe('## A\n- a1\n### C\n- c\n### B\n- b\n## D\n- d\n');
		// Blank lines before a heading stay with that heading when an insertion is split.
		expect(
			mergeMemory(
				'## A\n- a1\n',
				'## A\n- a1\n\n### Notes\n- a2\n',
				'## A\n- a1\n- a3\n\n## B\n- b1\n'
			)
		).toBe('## A\n- a1\n- a3\n\n### Notes\n- a2\n\n## B\n- b1\n');
	});

	it('drops a merge of two lines when one of them was edited meanwhile', () => {
		expect(
			mergeMemory(
				'- Deploy needs ops approval\n- Deploy on Fridays\n- a\n',
				'- Deploy needs ops approval\n- Deploy on Mondays\n- a\n',
				'- Deploy on Fridays, needs ops approval\n- a\n'
			)
		).toBe('- Deploy needs ops approval\n- Deploy on Mondays\n- a\n');
	});

	it('does not take a neighbour edited meanwhile for a version of a deleted line', () => {
		expect(
			mergeMemory(
				'- launch on Friday\n- uses SvelteKit\n',
				'- uses SvelteKit 5\n',
				'- launch on Friday at 5pm\n- uses SvelteKit\n'
			)
		).toBe('- uses SvelteKit 5\n');
	});

	it('drops a rewording that brings back what a long edit made meanwhile removed', () => {
		expect(
			mergeMemory(
				'- launch on Friday\n',
				'- launch on Monday next week\n',
				'- launch on Friday at 5pm\n'
			)
		).toBe('- launch on Monday next week\n');
	});

	it('does not keep a rewording of a line negated meanwhile', () => {
		expect(
			mergeMemory(
				'- Deploy on Friday\n- b\n',
				'- Do not deploy on Friday\n- b\n',
				'- Deploy on Friday at 5pm\n- b\n'
			)
		).toBe('- Do not deploy on Friday\n- b\n');
		for (const negated of ["- Can't deploy on Friday", '- We cannot deploy on Friday']) {
			expect(
				mergeMemory(
					'- Deploy on Friday\n- b\n',
					`${negated}\n- b\n`,
					'- Deploy on Friday at 5pm\n- b\n'
				)
			).toBe(`${negated}\n- b\n`);
		}
	});

	it('drops any rewording of a line edited meanwhile, even one with new words', () => {
		const cases: [string, string, string][] = [
			['- Call the vendor', '- Call the vendor with Don', '- Call the vendor by Friday'],
			['- uses Redis', '- uses Redis 7 with sentinel clustering', '- uses Redis cluster'],
			['- Deploy on Friday', '- Deploy on Friday, not on Monday', '- Deploy on Friday at 5pm']
		];
		for (const [b, c, p] of cases) {
			expect(mergeMemory(`${b}\n- b\n`, `${c}\n- b\n`, `${p}\n- b\n`)).toBe(`${c}\n- b\n`);
		}
		// The rewrite made the same edit and also a rewording: the edit stays, the rewording goes.
		expect(
			mergeMemory('- uses Redis\n', '- uses Redis 7\n', '- uses Redis 7\n- uses Redis cluster\n')
		).toBe('- uses Redis 7\n');
	});

	it('keeps a line added meanwhile in its section when the rewrite starts a new one there', () => {
		expect(mergeMemory('## A\n- a1\n', '## A\n- a1\n- a2\n', '## A\n- a1\n## B\n- b1\n')).toBe(
			'## A\n- a1\n- a2\n## B\n- b1\n'
		);
	});

	it('does not let a reformatted line undo an edit made meanwhile', () => {
		expect(
			mergeMemory(
				'- Standup on Tuesday at 10\n- Demo on Friday\n',
				'- Standup on Wednesday at 10\n- Demo on Friday\n',
				'- Standup: Tuesday, 10:00\n- Demo on Friday\n'
			)
		).toBe('- Standup on Wednesday at 10\n- Demo on Friday\n');
		expect(
			mergeMemory('- Uses Postgres 14\n', '- Uses Postgres 16\n', '- Uses PostgreSQL 14\n')
		).toBe('- Uses Postgres 16\n');
		// Bringing back one of the removed words is enough.
		expect(
			mergeMemory(
				'# P\n- Team meeting Tuesday 10am\n- end\n',
				'# P\n- Team meeting Wednesday 11am\n- end\n',
				'# P\n- Team meeting Tuesday, bring slides\n- end\n'
			)
		).toBe('# P\n- Team meeting Wednesday 11am\n- end\n');
		// The edit could belong to either line; neither deleted nor edited line comes back.
		expect(
			mergeMemory(
				'- Meeting on Monday at 10\n- Meeting on Tuesday at 10\n- x\n',
				'- Meeting on Wednesday at 10\n- x\n',
				'- Meeting on Monday at 10am\n- Meeting on Tuesday at 10am\n- x\n'
			)
		).toBe('- Meeting on Wednesday at 10\n- x\n');
	});

	it('drops a rewording of a line moved meanwhile', () => {
		expect(
			mergeMemory(
				'- a\n- Deadline on Friday\n- b\n',
				'- Deadline on Friday\n- a\n- b\n',
				'- a\n- Deadline on Friday at 5pm\n- b\n'
			)
		).toBe('- Deadline on Friday\n- a\n- b\n');
		expect(
			mergeMemory('- a\n- b\n- c\n- x\n', '- x\n- a\n- b\n- c\n', '- a\n- b\n- c\n- x reworded\n')
		).toBe('- x\n- a\n- b\n- c\n');
	});

	it('drops a longer rewording of a line deleted meanwhile, and every part of a split', () => {
		expect(
			mergeMemory(
				'- Launch Friday\n- Budget 5k\n',
				'- Budget 5k\n',
				'- Launch Friday, venue booked by Anna\n- Budget 5k\n'
			)
		).toBe('- Budget 5k\n');
		expect(
			mergeMemory(
				'- Anna owns frontend and design\n- z\n',
				'- z\n',
				'- Anna owns frontend\n- Anna owns design\n- z\n'
			)
		).toBe('- z\n');
	});

	it('keeps a heading both writers added in different sections', () => {
		const doc = '## A\n### Notes\n- a1\n## B\n### Notes\n- b1\n';
		expect(mergeMemory(doc, `${doc}## C\n### Notes\n- c1\n`, `${doc}## D\n### Notes\n- d1\n`)).toBe(
			`${doc}## D\n### Notes\n- d1\n## C\n### Notes\n- c1\n`
		);
	});

	it('keeps lines swapped meanwhile when the rewrite deleted one of them', () => {
		expect(
			mergeMemory(
				'- a\n- keep 1\n- keep 2\n- b\n',
				'- b\n- keep 1\n- keep 2\n- a\n',
				'- keep 1\n- keep 2\n- b\n'
			)
		).toBe('- b\n- keep 1\n- keep 2\n- a\n');
	});

	it('keeps repeated headings and blank lines the rewrite added', () => {
		const doc = '## A\n### Notes\n- a1\n\n## B\n### Notes\n- b1\n';
		expect(mergeMemory(doc, '## A\n### Notes\n- a1\n', `${doc}\n## C\n### Notes\n- c1\n`)).toBe(
			'## A\n### Notes\n- a1\n\n## C\n### Notes\n- c1\n'
		);
		expect(
			mergeMemory('# P\n\n- a\n', '# P\n\n- a\n\nUser para\n', '# P\n\n- a\n\n## New\n\n- n\n')
		).toBe('# P\n\n- a\n\nUser para\n\n## New\n\n- n\n');
	});

	it('does not split a rewrite insertion at a # line inside a code block (#65)', () => {
		expect(
			mergeMemory(
				'## A\n- a1\n',
				'## A\n- a1\n- a2\n',
				'## A\n- a1\n- a3\n```sh\n# install\nnpm i\n```\n'
			)
		).toBe('## A\n- a1\n- a3\n```sh\n# install\nnpm i\n```\n- a2\n');
		// A real heading after the block still starts a new section.
		expect(
			mergeMemory(
				'## A\n- a1\n',
				'## A\n- a1\n- a2\n',
				'## A\n- a1\n- a3\n```\n# x\n```\n## B\n- b1\n'
			)
		).toBe('## A\n- a1\n- a3\n```\n# x\n```\n- a2\n## B\n- b1\n');
	});

	it('does not split lines added meanwhile at a # line inside a code block (#65)', () => {
		expect(
			mergeMemory('## A\n- a1\n', '## A\n- a1\n- a2\n```\n# x\n```\n', '## A\n- a1\n## B\n- b1\n')
		).toBe('## A\n- a1\n- a2\n```\n# x\n```\n## B\n- b1\n');
	});

	it('keeps a code block both writers added once, # lines included (#65)', () => {
		expect(
			mergeMemory(
				'## A\n- a1\n## C\n- c\n',
				'## A\n- a1\n```\n# run\nmake\n```\n## C\n- c\n',
				'## A\n- a1\n## C\n- c\n```\n# run\nmake\n```\n'
			)
		).toBe('## A\n- a1\n```\n# run\nmake\n```\n## C\n- c\n');
		// Also when a heading elsewhere has the same text as the # line.
		expect(
			mergeMemory(
				'# run\n## A\n- a1\n## C\n- c\n',
				'# run\n## A\n- a1\n```\n# run\nmake\n```\n## C\n- c\n',
				'# run\n## A\n- a1\n## C\n- c\n```\n# run\nmake\n```\n'
			)
		).toBe('# run\n## A\n- a1\n```\n# run\nmake\n```\n## C\n- c\n');
		// A heading both added still repeats next to a plain line with its text.
		expect(
			mergeMemory(
				'## A\n```\n### x\n```\n',
				'## A\n```\n### x\n```\n## B\n### x\n- b\n',
				'## A\n```\n### x\n```\n## C\n### x\n- c\n'
			)
		).toBe('## A\n```\n### x\n```\n## C\n### x\n- c\n## B\n### x\n- b\n');
	});

	it('drops a moved heading, not a code line with its text, when the move is blocked (#65)', () => {
		const base = '# run\n- r\n## A\n- a\n## B\n- b1\n- b2\n- b3\n';
		const current = base.replace('- r\n', '- r2\n');
		const kept = '# run\n- r2\n## A\n- a\n';
		expect(
			mergeMemory(
				base,
				current,
				'## A\n- a\n```\n# run\nmake\n```\n## B\n- b1\n- b2\n- b3\n# run\n- r\n'
			)
		).toBe(`${kept}\`\`\`\n# run\nmake\n\`\`\`\n## B\n- b1\n- b2\n- b3\n`);
		expect(
			mergeMemory(
				base,
				current,
				'## A\n- a\n## B\n- b1\n- b2\n- b3\n# run\n- r\n```\n# run\nmake\n```\n'
			)
		).toBe(`${kept}## B\n- b1\n- b2\n- b3\n\`\`\`\n# run\nmake\n\`\`\`\n`);
	});

	it('treats a # line in a code block as a plain line when pairing rewordings (#65)', () => {
		// The rewrite's longer wording of a line edited meanwhile is dropped, as for any plain line.
		expect(
			mergeMemory(
				'## A\n- x\n```\n# install all deps\n```\n',
				'## A\n- x\n```\n# install all deps first\n```\n',
				'## A\n- x\n```\n# install all deps with npm ci then run tests\n```\n'
			)
		).toBe('## A\n- x\n```\n# install all deps first\n```\n');
	});

	it('finds code blocks the way markdown does (#65)', () => {
		const merge = (insert: string) =>
			mergeMemory('## A\n- a1\n', '## A\n- a1\n- a2\n', `## A\n- a1\n- a3\n${insert}`);
		// Tildes, and a fence closed only by a run of the same character at least as long.
		expect(merge('~~~~\n# x\n~~~\n```\n## y\n~~~~\n')).toBe(
			'## A\n- a1\n- a3\n~~~~\n# x\n~~~\n```\n## y\n~~~~\n- a2\n'
		);
		// An unclosed fence runs to the end.
		expect(merge('```\n# x\n')).toBe('## A\n- a1\n- a3\n```\n# x\n- a2\n');
		// Backticks with a backtick after them are inline code, not a fence.
		expect(merge('``` see `x`\n## B\n- b1\n')).toBe(
			'## A\n- a1\n- a3\n``` see `x`\n- a2\n## B\n- b1\n'
		);
		// Four spaces of indent make an indented code block, not a fence.
		expect(merge('    ```\n## B\n- b1\n')).toBe('## A\n- a1\n- a3\n    ```\n- a2\n## B\n- b1\n');
	});

	describe('code blocks both writers added (#85)', () => {
		const fence = '```';
		const block = (...lines: string[]) => [fence, ...lines, fence].join('\n');

		it('keeps the fences of a heading the other writer wrapped and a block the rewrite added', () => {
			// The wrapping fence closes before the rewrite's block starts, so no fence is lost.
			expect(
				mergeMemory('# run\n', `${block('# run')}\n`, `# run\n${block('# run', 'make')}\n`)
			).toBe(`${block('# run')}\n${block('# run', 'make')}\n`);
		});

		it('keeps both blocks whole when each writer added one at the same spot', () => {
			const base = '## A\n- a\n';
			expect(mergeMemory(base, `${base}${block('x')}\n`, `${base}${block('y')}\n`)).toBe(
				`${base}${block('y')}\n${block('x')}\n`
			);
			// Also with other lines around, and with tildes.
			expect(
				mergeMemory(
					'## A\n- a\n- b\n',
					'## A\n- a\n- b\n~~~\nx\n~~~\n',
					'## A\n- a\n- b\n~~~\ny\n~~~\n- c\n'
				)
			).toBe('## A\n- a\n- b\n~~~\ny\n~~~\n- c\n~~~\nx\n~~~\n');
		});

		it('keeps a block that shares its fence lines and a line with another block', () => {
			const base = '## A\n- a\n';
			expect(
				mergeMemory(base, `${base}${block('make')}\n`, `${base}${block('make', 'test')}\n`)
			).toBe(`${base}${block('make', 'test')}\n${block('make')}\n`);
			// Blocks the base already has twice stay twice.
			expect(
				mergeMemory(base, `${base}${block('x')}\n${block('x')}\n`, `${base}${block('x')}\n`)
			).toBe(`${base}${block('x')}\n${block('x')}\n`);
		});

		it('keeps a line the other writer fenced and the rewrite moved', () => {
			expect(
				mergeMemory(
					'## A\n- x\n- a\n## B\n- b\n',
					'## A\n```\n- x\n```\n- a\n## B\n- b\n',
					'## A\n- a\n## B\n- b\n- x\n'
				)
			).toBe('## A\n```\n```\n- a\n## B\n- b\n- x\n');
		});

		it('keeps a line the rewrite added inside a block the other writer split', () => {
			expect(
				mergeMemory(
					'## A\n```\na\nb\n```\n',
					'## A\n```\na\n```\n\n```\nb\n```\n',
					'## A\n```\na\nc\nb\n```\n'
				)
			).toBe('## A\n```\na\nc\n```\n\n```\nb\n```\n');
		});

		it('places a block after fences the other writer closed, after earlier changes', () => {
			expect(
				mergeMemory(
					'# R\n- a\n- b\n',
					'# R\n- a1\n- a2\n- a3\n```\n# R\n```\n- b\n',
					'# R\n- a\n```\n# R\nmake\n```\n- b\n'
				)
			).toBe('# R\n- a1\n- a2\n- a3\n```\n# R\n```\n```\n# R\nmake\n```\n- b\n');
		});

		it('places an unclosed block after the fences the other writer closed', () => {
			expect(mergeMemory('# run\n', `${block('# run')}\n`, '# run\n~~~\ny\n')).toBe(
				`${block('# run')}\n~~~\ny\n`
			);
		});

		it('keeps the fences of blocks both writers put where one line was', () => {
			expect(mergeMemory('old\n', `${block('x')}\n`, `${block('y')}\n`)).toBe(
				`${block('x')}\n${block('y')}\n`
			);
			// A block both wrote is the same change, once; the line after it still comes.
			expect(mergeMemory('old\n', `${block('x')}\n`, `${block('x')}\n- n\n`)).toBe(
				`${block('x')}\n- n\n`
			);
		});

		it('keeps a whole block in the fallback for documents too large to diff', () => {
			const lines = (name: string) => Array.from({ length: 2100 }, (_, i) => `- ${name} ${i}`);
			const base = lines('line');
			const current = ['- changed', ...base.slice(1), ...block('x').split('\n')].join('\n');
			const proposed = [...lines('other'), ...block('y').split('\n')].join('\n');
			const out = mergeMemory(base.join('\n'), current, proposed);
			expect(out.endsWith(`- other 2099\n${block('y')}\n`)).toBe(true);
			// A block either document has already is not added again.
			const same = mergeMemory(
				base.join('\n'),
				current,
				[...lines('other'), ...block('x').split('\n')].join('\n')
			);
			expect(same.split('\n').filter((l) => l === fence)).toHaveLength(2);
		});

		it('keeps a closing fence both writers added for one block once', () => {
			expect(mergeMemory('```\na\n', '```\na\n```\n', '```\na\nb\n```\n')).toBe('```\na\nb\n```\n');
			expect(mergeMemory('```\na\n', '```\na\n```\n- n\n', '```\na\nb\n```\n')).toBe(
				'```\na\nb\n```\n- n\n'
			);
		});

		it('treats a fence-like line inside a block as an ordinary line', () => {
			// The rewrite's longer wording of an edited line is dropped, and the `~~~` line stays.
			expect(
				mergeMemory(
					'````\n- launch on Friday\n````\n',
					'````\n- launch on Monday\n````\n',
					'````\n~~~\n- launch on Friday at 5pm\n````\n'
				)
			).toBe('````\n- launch on Monday\n~~~\n````\n');
		});

		it('does not take lines inside a longer block for a copy of a block', () => {
			// The rewrite's standalone block is not the nested one inside the other writer's block.
			expect(mergeMemory('old\n', '````\n```\nx\n```\n````\n', '```\nx\n```\n')).toBe(
				'````\n```\nx\n```\n````\n```\nx\n```\n'
			);
		});

		it('counts a block as the merged document has it, also when a line was edited around it', () => {
			// `x` was a plain line in the base, so the kept block has it at its old level.
			expect(
				mergeMemory(
					'x\n- old\n## A\n- a\n',
					'```\nx\n```\n- mine\n## A\n- a\n',
					'## A\n- a\n```\nx\n```\n'
				)
			).toBe('```\nx\n```\n- mine\n## A\n- a\n');
		});

		it('matches a block only within one change of the other writer', () => {
			// The unchanged KEEP line sits between two of their changes, so there is no copy.
			expect(mergeMemory('old1\nKEEP\nold2\n', '```\nx\nKEEP\n```\n', '```\nx\n```\n')).toBe(
				'```\nx\nKEEP\n```\n```\nx\n```\n'
			);
		});

		it('keeps fences balanced when an unchanged line splits the rewrite block', () => {
			expect(
				mergeMemory('old\nanchor\n', '```\nx\nA\n```\nanchor\n', '```\nx\nanchor\n```\n')
			).toBe('```\nx\nA\n```\n```\nanchor\n```\n');
		});

		it('drops a block that rewords a line the other writer changed, as it would a line', () => {
			expect(
				mergeMemory(
					'~~~\n- launch on Friday\n~~~\n',
					'~~~\n- launch on Monday\n~~~\n',
					'```\n- launch on Friday at 5pm\n```\n'
				)
			).toBe('~~~\n- launch on Monday\n~~~\n');
			// A block about something else stays whole.
			expect(
				mergeMemory(
					'~~~\n- launch on Friday\n~~~\n',
					'~~~\n- launch on Monday\n~~~\n',
					'```\nnpm run build\n```\n'
				)
			).toBe('~~~\n- launch on Monday\n~~~\n```\nnpm run build\n```\n');
		});

		it('keeps a block both added in different places once, as a whole', () => {
			const base = '## A\n- a\n## B\n- b\n';
			expect(
				mergeMemory(
					base,
					'## A\n- a\n```\nx\n```\n## B\n- b\n',
					'## A\n- a\n## B\n- b\n```\nx\n```\n'
				)
			).toBe('## A\n- a\n```\nx\n```\n## B\n- b\n');
			// The rewrite's other block stays with its fences when its twin is dropped.
			expect(
				mergeMemory(
					base,
					'## A\n- a\n```\nx\n```\n## B\n- b\n',
					'## A\n- a\n## B\n- b\n```\ny\n```\n```\nx\n```\n'
				)
			).toBe('## A\n- a\n```\nx\n```\n## B\n- b\n```\ny\n```\n');
		});

		it('keeps a baseline fact the rewrite moved into a block it loses', () => {
			const base = '~~~\n- launch on Friday\n~~~\n\n## Notes\n- nightly backups\n';
			const current = '~~~\n- launch on Monday\n~~~\n\n## Notes\n- nightly backups\n';
			const proposed = '```\n- launch on Friday at 5pm\n- nightly backups\n```\n\n## Notes\n';
			const out = mergeMemory(base, current, proposed);
			expect(out).toContain('- launch on Monday');
			expect(out).toContain('- nightly backups');
			expect(out).not.toContain('5pm');
			expect(out.match(/^(```|~~~)/gm)?.length).toBe(2);
		});

		it('does not leave a block open when the other writer removed its closing fence', () => {
			// The rewrite moved the opening fence up and changed the content; the other
			// writer had removed the fences around the old content.
			expect(
				mergeMemory(
					'## Build\nmake\n```sh\nnpm test\n```\n## Notes\n- n\n',
					'## Build\nmake\nnpm test\n## Notes\n- n\n',
					'## Build\n```sh\nmake\nnpm run lint\n```\n## Notes\n- n\n'
				)
			).toBe('## Build\nmake\nnpm test\nnpm run lint\n## Notes\n- n\n');
			expect(mergeMemory('- a\n~~~\n~~~\n', '- a\n', '~~~\n- a\n- b\n~~~\n')).toBe('- a\n- b\n');
			expect(mergeMemory('```\n## b\n```\n', '', '```\nmake\n```\n## b\n')).toBe('make\n');
		});

		it('drops only the opening fence it removes, not what the block held', () => {
			const out = mergeMemory(
				'## Build\nmake\n~~~\nnpm test\n```ts\nx\n~~~\n## Notes\n- n\n',
				'## Build\nmake\nnpm test\n```ts\nx\n## Notes\n- n\n',
				'## Build\n~~~\nmake\nnpm run lint\n```ts\nx\n~~~\n## Notes\n- n\n'
			);
			expect(out).not.toContain('~~~');
			for (const line of ['make', 'npm test', 'npm run lint', '```ts', 'x', '- n']) {
				expect(out.split('\n')).toContain(line);
			}
		});

		it("keeps the rewrite's own unclosed block, and only that one", () => {
			// An earlier block with the same opening fence loses its close; it is not the final one.
			expect(
				mergeMemory(
					'## Build\nmake\n```sh\nnpm test\n```\n## Notes\n- n\n',
					'## Build\nmake\nnpm test\n## Notes\n- n\n',
					'## Build\n```sh\nmake\nnpm run lint\n```\n## Notes\n- n\n```sh\nx\n'
				)
			).toBe('## Build\nmake\nnpm test\nnpm run lint\n## Notes\n- n\n```sh\nx\n');
			// The other writer's line inside the rewrite's final unclosed block does not undo it.
			expect(mergeMemory('- a\nanchor\n', '- a\nx\nanchor\n', '- a\n```ts\nanchor\ny\n')).toBe(
				'- a\n```ts\nx\nanchor\ny\n'
			);
		});

		it('does not take a fence-like line inside the final block for its opener', () => {
			// The second ```ts is content of the unclosed block, not a block of its own.
			expect(
				mergeMemory('- a\nanchor\n', '- a\nx\nanchor\n', '- a\n```ts\nanchor\n```ts\ny\n')
			).toBe('- a\n```ts\nx\nanchor\n```ts\ny\n');
		});

		it("keeps the other writer's block when the rewrite fences slightly different lines", () => {
			const merge = mergeMemory;
			// One block on each side, with different bounds.
			expect(merge('a\nb\n', '```\na\nb\n```\n', '```\na\n```\nb\n')).toBe('```\na\nb\n```\n');
			expect(merge('a\nb\n', '```\na\nb\n```\n', 'a\n```\nb\n```\n')).toBe('```\na\nb\n```\n');
			expect(merge('a\nb\nc\n', '```\na\nb\n```\nc\n', 'a\n```\nb\nc\n```\n')).toBe(
				'```\na\nb\n```\nc\n'
			);
			expect(
				merge(
					'x\n# run\nmake\ny\n',
					'x\n```sh\n# run\nmake\n```\ny\n',
					'x\n```sh\n# run\n```\nmake\ny\n'
				)
			).toBe('x\n```sh\n# run\nmake\n```\ny\n');
		});

		it('keeps a block the other writer left open', () => {
			expect(mergeMemory('- a\n', '- a\n```\nx\n', '- a\n- b\n')).toBe('- a\n- b\n```\nx\n');
		});

		it('does not restore a fact the other writer deleted from a rejected block', () => {
			const base = '~~~\n- launch on Friday\n~~~\n\n## Notes\n- nightly backups\n';
			const current = '~~~\n- launch on Monday\n~~~\n\n## Notes\n';
			const proposed = '```\n- launch on Friday at 5pm\n- nightly backups\n```\n\n## Notes\n';
			const out = mergeMemory(base, current, proposed);
			expect(out).toContain('- launch on Monday');
			expect(out).not.toContain('nightly backups');
			expect(out).not.toContain('5pm');
		});
	});

	it('falls back to appending new lines for documents too large to diff', () => {
		const big = Array.from({ length: 2100 }, (_, i) => `- line ${i}`).join('\n');
		const current = big.replace('- line 0\n', '- line zero\n').replace('- line 9\n', '');
		const proposed = Array.from({ length: 2100 }, (_, i) => `- other ${i}`).join('\n');
		const out = mergeMemory(big, current, proposed);
		expect(out.startsWith('- line zero\n- line 1\n')).toBe(true);
		expect(out).not.toContain('- line 9\n');
		expect(out.endsWith('- other 2099\n')).toBe(true);
	});
});
