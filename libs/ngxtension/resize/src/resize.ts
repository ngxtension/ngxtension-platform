import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
	DestroyRef,
	Directive,
	ElementRef,
	Input,
	NgZone,
	PLATFORM_ID,
	inject,
	output,
	type OnInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { createInjectionToken } from 'ngxtension/create-injection-token';
import {
	Observable,
	ReplaySubject,
	Subject,
	debounceTime,
	fromEvent,
	of,
	pipe,
	share,
	takeUntil,
	type MonoTypeOperatorFunction,
} from 'rxjs';

export type ResizeOptions = {
	box: ResizeObserverBoxOptions;
	debounce: number | { scroll: number; resize: number };
	scroll: boolean;
	offsetSize: boolean;
	emitInZone: boolean;
	emitInitialResult: boolean;
};

export const defaultResizeOptions: ResizeOptions = {
	box: 'content-box',
	scroll: false,
	offsetSize: false,
	debounce: { scroll: 50, resize: 0 },
	emitInZone: true,
	emitInitialResult: false,
};

export const [injectResizeOptions, provideResizeOptions, NGX_RESIZE_OPTIONS] =
	createInjectionToken(() => defaultResizeOptions);

export type ResizeResult = {
	readonly entries: ReadonlyArray<ResizeObserverEntry>;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
	readonly dpr: number;
};

/**
 * `injectResize` returns an `Observable<ResizeResult>` that observes the `resize` event on the Host element
 * of the component. `options` passed in is merged with default options
 *
 * @see {@link defaultResizeOptions}
 *
 * @param {Partial<ResizeOptions>} [options={}]
 * @see {@link ResizeOptions}
 *
 * @returns {Observable<ResizeResult>}
 * @see {@link ResizeResult}
 */
export function injectResize(
	options: Partial<ResizeOptions> = {},
): Observable<ResizeResult> {
	const [{ nativeElement }, zone, document, platformId] = [
		inject(ElementRef) as ElementRef<HTMLElement>,
		inject(NgZone),
		inject(DOCUMENT),
		inject(PLATFORM_ID),
	];
	const mergedOptions = { ...injectResizeOptions(), ...options };
	return createResizeStream(
		mergedOptions,
		nativeElement,
		document,
		zone,
		platformId,
	);
}

/**
 * A directive to be used on any element instead of the Host element. For Host element, there are 3 approaches:
 * - use {@link injectResize}
 * - use `hostDirectives`  with `HostListener` on `ngxResize`
 *
 * @param {Partial<ResizeOptions>} - partial options to control `Resize` behavior. merged with default options
 * @see {@link defaultResizeOptions}
 *
 * @returns {ResizeResult} - as an Output `(ngxResize)`
 */
@Directive({ selector: '[ngxResize]', standalone: true })
export class NgxResize implements OnInit {
	private host = inject(ElementRef);
	private zone = inject(NgZone);
	private document = inject(DOCUMENT);
	private resizeOptions = injectResizeOptions();
	private destroyRef = inject(DestroyRef);
	private platformId = inject(PLATFORM_ID);

	@Input() ngxResizeOptions: Partial<ResizeOptions> = {};
	readonly ngxResize = output<ResizeResult>();

	ngOnInit() {
		const mergedOptions = { ...this.resizeOptions, ...this.ngxResizeOptions };
		createResizeStream(
			mergedOptions,
			this.host.nativeElement,
			this.document,
			this.zone,
			this.platformId,
		)
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe((result) => this.ngxResize.emit(result));
	}
}

// return ResizeResult observable
function createResizeStream(
	{
		debounce,
		scroll,
		offsetSize,
		box,
		emitInZone,
		emitInitialResult,
	}: ResizeOptions,
	nativeElement: HTMLElement,
	document: Document,
	zone: NgZone,
	platformId?: any,
) {
	if (!isPlatformBrowser(platformId)) {
		return of();
	}

	const window = document.defaultView;
	const screen = window?.screen;
	const isSupport = !!window?.ResizeObserver;

	let lastBounds: Omit<ResizeResult, 'entries' | 'dpr'>;
	let lastEntries: ResizeObserverEntry[] = [];

	const scrollContainers: HTMLOrSVGElement[] | null = findScrollContainers(
		nativeElement,
		window,
		document.body,
	);

	// set actual debounce values early, so effects know if they should react accordingly
	const scrollDebounce = debounce
		? typeof debounce === 'number'
			? debounce
			: debounce.scroll
		: null;
	const resizeDebounce = debounce
		? typeof debounce === 'number'
			? debounce
			: debounce.resize
		: null;

	return new Observable<ResizeResult>((subscriber) => {
		if (!isSupport) {
			subscriber.error(
				'[ngx-resize] your browser does not support ResizeObserver. Please consider using a polyfill',
			);
			return;
		}

		let observer: ResizeObserver | undefined;
		const torndown$ = new ReplaySubject<void>(1);
		const resizeObserverEntries$ = new Subject<ResizeObserverEntry[]>();

		// a debounce of 0 (or none/non-positive) means events are emitted right away
		const debounceAndTorndown = <T>(
			debounceMs: number | null,
		): MonoTypeOperatorFunction<T> => {
			return debounceMs !== null && debounceMs > 0
				? pipe(debounceTime(debounceMs), takeUntil(torndown$))
				: takeUntil(torndown$);
		};

		zone.runOutsideAngular(() => {
			if (emitInitialResult) {
				const [result] = calculateResult(nativeElement, window, offsetSize, []);
				if (emitInZone) zone.run(() => void subscriber.next(result));
				else subscriber.next(result);
			}

			const callback = (entries: ResizeObserverEntry[]) => {
				lastEntries = entries;
				const [result, size] = calculateResult(
					nativeElement,
					window,
					offsetSize,
					entries,
				);

				if (emitInZone) zone.run(() => void subscriber.next(result));
				else subscriber.next(result);

				if (!areBoundsEqual(lastBounds || {}, size)) lastBounds = size;
			};

			const boundCallback = () => void callback(lastEntries);

			// ResizeObserver callbacks use the scroll debounce (as react-use-measure does)
			resizeObserverEntries$
				.pipe(debounceAndTorndown(scrollDebounce))
				.subscribe(callback);

			observer = new ResizeObserver((entries) =>
				resizeObserverEntries$.next(entries),
			);

			observer.observe(nativeElement, { box });
			if (scroll) {
				if (scrollContainers) {
					scrollContainers.forEach((scrollContainer) => {
						fromEvent(scrollContainer as HTMLElement, 'scroll', {
							capture: true,
							passive: true,
						})
							.pipe(debounceAndTorndown(scrollDebounce))
							.subscribe(boundCallback);
					});
				}

				fromEvent(window, 'scroll', { capture: true, passive: true })
					.pipe(debounceAndTorndown(scrollDebounce))
					.subscribe(boundCallback);
			}

			fromEvent(window, 'resize')
				.pipe(debounceAndTorndown(resizeDebounce))
				.subscribe(boundCallback);

			if (
				screen &&
				'orientation' in screen &&
				'addEventListener' in screen.orientation
			) {
				fromEvent(screen.orientation, 'change')
					.pipe(debounceAndTorndown(scrollDebounce))
					.subscribe(boundCallback);
			} else if (window && 'orientationchange' in window) {
				fromEvent(window, 'orientationchange')
					.pipe(debounceAndTorndown(scrollDebounce))
					.subscribe(boundCallback);
			}
		});

		return () => {
			if (observer) {
				observer.unobserve(nativeElement);
				observer.disconnect();
			}
			resizeObserverEntries$.complete();
			torndown$.next();
			torndown$.complete();
		};
	}).pipe(share({ connector: () => new ReplaySubject(1) }));
}

function calculateResult(
	nativeElement: HTMLElement,
	window: Window,
	offsetSize: boolean,
	entries: ResizeObserverEntry[],
): [ResizeResult, Omit<DOMRect, 'toJSON'>] {
	const { left, top, width, height, bottom, right, x, y } =
		nativeElement.getBoundingClientRect();
	const size = { left, top, width, height, bottom, right, x, y };

	if (nativeElement instanceof HTMLElement && offsetSize) {
		size.height = nativeElement.offsetHeight;
		size.width = nativeElement.offsetWidth;
	}

	Object.freeze(size);
	return [{ entries, dpr: window.devicePixelRatio, ...size }, size];
}

// Returns a list of scroll offsets
function findScrollContainers(
	element: HTMLOrSVGElement | null,
	window: Window | null,
	documentBody: HTMLElement,
): HTMLOrSVGElement[] {
	const result: HTMLOrSVGElement[] = [];
	if (!element || !window || element === documentBody) return result;
	const { overflow, overflowX, overflowY } = window.getComputedStyle(
		element as HTMLElement,
	);
	if (
		[overflow, overflowX, overflowY].some(
			(prop) => prop === 'auto' || prop === 'scroll',
		)
	)
		result.push(element);
	return [
		...result,
		...findScrollContainers(
			(element as HTMLElement).parentElement,
			window,
			documentBody,
		),
	];
}

// Checks if element boundaries are equal
const keys: (keyof Omit<ResizeResult, 'entries' | 'dpr'>)[] = [
	'x',
	'y',
	'top',
	'bottom',
	'left',
	'right',
	'width',
	'height',
];
const areBoundsEqual = (
	a: Omit<ResizeResult, 'entries' | 'dpr'>,
	b: Omit<ResizeResult, 'entries' | 'dpr'>,
) => keys.every((key) => a[key] === b[key]);
