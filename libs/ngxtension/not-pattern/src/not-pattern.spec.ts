import { FormControl } from '@angular/forms';
import { notPattern } from './not-pattern';

describe('notPattern', () => {
	it('should return null if no pattern is provided', () => {
		const control = new FormControl('test');
		const validator = notPattern('');
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should return null for empty input values', () => {
		const control = new FormControl('');
		const validator = notPattern(/[0-9]/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should return null when value does not match the pattern', () => {
		const control = new FormControl('abc');
		const validator = notPattern(/[0-9]/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should return error when value matches the pattern', () => {
		const control = new FormControl('abc123');
		const validator = notPattern(/[0-9]/);
		const result = validator(control);

		expect(result).toEqual({
			notPattern: {
				disallowedPattern: '/[0-9]/',
				actualValue: 'abc123',
			},
		});
	});

	it('should work with string patterns', () => {
		const control = new FormControl('abc123');
		const validator = notPattern('abc123');
		const result = validator(control);

		expect(result).toEqual({
			notPattern: {
				disallowedPattern: '^abc123$',
				actualValue: 'abc123',
			},
		});
	});

	it('should be able to query the presence of the validator', () => {
		const validator = notPattern(/[0-9]/);
		const control = new FormControl('test', validator);
		const hasValidator = control.hasValidator(validator);

		expect(hasValidator).toBe(true);
	});

	it('should handle null values', () => {
		const control = new FormControl(null);
		const validator = notPattern(/[0-9]/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should handle array values', () => {
		const control = new FormControl([]);
		const validator = notPattern(/[0-9]/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should handle Set values', () => {
		const control = new FormControl(new Set());
		const validator = notPattern(/[0-9]/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should not test the string form of a non-empty Set', () => {
		// String(new Set(['1'])) is '[object Set]', which matches /[a-z]/
		const control = new FormControl(new Set(['1']));
		const validator = notPattern(/[a-z]/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should not test the string form of an object', () => {
		const control = new FormControl({ name: '123' });
		const validator = notPattern(/object/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should not test the string form of a non-empty array', () => {
		const control = new FormControl(['abc', '123']);
		const validator = notPattern(/,/);
		const result = validator(control);

		expect(result).toBeNull();
	});

	it('should test number values including 0', () => {
		const control = new FormControl(42);
		const validator = notPattern(/^4/);
		expect(validator(control)).toEqual({
			notPattern: {
				disallowedPattern: '/^4/',
				actualValue: 42,
			},
		});

		const zeroControl = new FormControl(0);
		expect(notPattern(/^0$/)(zeroControl)).toEqual({
			notPattern: {
				disallowedPattern: '/^0$/',
				actualValue: 0,
			},
		});
	});

	it.each([true, false, NaN, Infinity, -Infinity])(
		'should not test non-finite numbers or booleans (%p)',
		(value) => {
			const control = new FormControl(value);
			const validator = notPattern(/[a-z]/i);
			expect(validator(control)).toBeNull();
		},
	);
});
