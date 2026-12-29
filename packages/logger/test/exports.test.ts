import { describe, expect, it } from 'vitest';

import * as file from '../src/file/index.js';
import * as main from '../src/index.js';

describe('public API', () => {
	it('exports exactly these names from "."', () => {
		expect(Object.keys(main).sort()).toMatchSnapshot();
	});

	it('exports exactly these names from "./file"', () => {
		expect(Object.keys(file).sort()).toMatchSnapshot();
	});
});
