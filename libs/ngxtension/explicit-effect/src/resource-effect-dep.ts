import { Resource, ResourceStatus } from '@angular/core';

export type ResourceSnapshot<T> = {
	readonly value: T | undefined;
	readonly status: ResourceStatus;
	readonly error: unknown;
	readonly isLoading: boolean;
	readonly hasValue: boolean;
};

export function isResource(value: unknown): value is Resource<unknown> {
	return (
		typeof value === 'object' &&
		value !== null &&
		'value' in value &&
		'status' in value &&
		'isLoading' in value &&
		'error' in value &&
		'hasValue' in value &&
		typeof (value as Resource<unknown>).hasValue === 'function'
	);
}

/**
 * Reads a `Resource` without calling `value()` when `hasValue()` is false.
 */
export function readResourceSnapshot<T>(
	resource: Resource<T>,
): ResourceSnapshot<T> {
	const status = resource.status();
	const error = resource.error();
	const isLoading = resource.isLoading();
	const hasValue = resource.hasValue();
	const value = hasValue ? resource.value() : undefined;

	return { value, status, error, isLoading, hasValue };
}

/**
 * Dependency reader for `explicitEffect` that returns `T | undefined` and never
 * throws from `resource.value()` when the resource has no value.
 */
export function resourceValue<T>(resource: Resource<T>): () => T | undefined {
	return () => {
		const snapshot = readResourceSnapshot(resource);
		return snapshot.value;
	};
}

/**
 * Dependency reader for `explicitEffect` that returns the full resource snapshot.
 */
export function resourceSnapshot<T>(
	resource: Resource<T>,
): () => ResourceSnapshot<T> {
	return () => readResourceSnapshot(resource);
}
