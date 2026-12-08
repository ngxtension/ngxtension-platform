import {
	AbstractControl,
	ValidationErrors,
	ValidatorFn,
	Validators,
} from '@angular/forms';

/**
 * @description
 * Validator that performs pattern matching against a string input that should NOT match the pattern.
 * Opposite of Angular's built-in pattern validator.
 *
 * @usageNotes
 *
 * ```typescript
 * const control = new FormControl('abc', notPattern(/[0-9]/));
 * console.log(control.errors); // null - valid because 'abc' does not contain numbers
 *
 * const control2 = new FormControl('abc123', notPattern(/[0-9]/));
 * console.log(control2.errors); // {notPattern: {disallowedPattern: '/[0-9]/', actualValue: 'abc123'}} - invalid because it contains numbers
 * ```
 *
 * Only non-empty string and finite number values are tested. Empty values and other types
 * (arrays, Sets, objects, booleans, `NaN`, `Infinity`) are treated as valid.
 *
 * @param pattern A regular expression or string to match against
 * @returns A validator function that returns an error map with the `notPattern` property
 * if the validation check fails, otherwise `null`.
 */
export function notPattern(pattern: string | RegExp): ValidatorFn {
	if (!pattern) return Validators.nullValidator;
	let regex: RegExp;
	let regexStr: string;
	if (typeof pattern === 'string') {
		regexStr = '';

		if (pattern.charAt(0) !== '^') regexStr += '^';

		regexStr += pattern;

		if (pattern.charAt(pattern.length - 1) !== '$') regexStr += '$';

		regex = new RegExp(regexStr);
	} else {
		regexStr = pattern.toString();
		regex = pattern;
	}
	return (control: AbstractControl): ValidationErrors | null => {
		const value: unknown = control.value;
		// only non-empty strings and finite numbers have a meaningful text form to test;
		// other values (arrays, Sets, objects, booleans, NaN, Infinity) are treated as valid
		if (typeof value === 'string') {
			if (value.length === 0) {
				return null; // don't validate empty values to allow optional controls
			}
		} else if (typeof value !== 'number' || !Number.isFinite(value)) {
			return null;
		}
		return regex.test(String(value))
			? { notPattern: { disallowedPattern: regexStr, actualValue: value } }
			: null;
	};
}
