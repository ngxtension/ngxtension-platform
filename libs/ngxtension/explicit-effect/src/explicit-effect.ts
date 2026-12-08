import {
	CreateEffectOptions,
	effect,
	EffectCleanupRegisterFn,
	EffectRef,
	Resource,
	untracked,
} from '@angular/core';
import {
	isResource,
	readResourceSnapshot,
	ResourceSnapshot,
} from './resource-effect-dep';

type ExplicitEffectDepFn<T> = () => T;

export type ExplicitEffectDependency<T = unknown> =
	| ExplicitEffectDepFn<T>
	| Resource<T>;

type ResolveExplicitEffectValue<D> =
	D extends Resource<infer TValue>
		? ResourceSnapshot<TValue>
		: D extends ExplicitEffectDepFn<infer V>
			? V
			: never;

type ExplicitEffectParams<
	Deps extends readonly ExplicitEffectDependency<unknown>[],
> = {
	-readonly [K in keyof Deps]: ResolveExplicitEffectValue<Deps[K]>;
};

function readExplicitEffectDep(
	dep: ExplicitEffectDependency<unknown>,
): unknown {
	if (isResource(dep)) {
		return readResourceSnapshot(dep);
	}
	return dep();
}

/**
 * Extend the regular set of effect options
 */
declare interface CreateExplicitEffectOptions extends CreateEffectOptions {
	/**
	 * Option that allows the computation not to execute immediately, but only run on first change.
	 */
	defer?: boolean;
}

/**
 * This explicit effect function will take the dependencies and the function to run when the dependencies change.
 *
 * @example
 * ```typescript
 * import { explicitEffect } from 'ngxtension/explicit-effect';
 *
 * const count = signal(0);
 * const state = signal('idle');
 *
 * explicitEffect([count, state], ([count, state], cleanup) => {
 *   console.log('count updated', count, state);
 *
 *   cleanup(() => {
 *     console.log('cleanup');
 *   });
 * });
 * ```
 *
 * @param deps - The dependencies that the effect will run on
 * @param fn - The function to run when the dependencies change
 * @param options - The options for the effect with the addition of defer (it allows the computation to run on first change, not immediately)
 */
export function explicitEffect<
	const Deps extends readonly [...ExplicitEffectDependency<unknown>[]],
>(
	deps: Deps,
	fn: (
		deps: ExplicitEffectParams<Deps>,
		onCleanup: EffectCleanupRegisterFn,
	) => void,
	options?: CreateExplicitEffectOptions | undefined,
): EffectRef {
	let defer = options && options.defer;
	return effect((onCleanup) => {
		const depValues = deps.map((dep) => readExplicitEffectDep(dep));
		untracked(() => {
			if (!defer) {
				fn(depValues as any, onCleanup);
			}
			defer = false;
		});
	}, options);
}
