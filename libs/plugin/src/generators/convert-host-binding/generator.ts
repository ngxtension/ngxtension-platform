import {
	getProjects,
	logger,
	readJson,
	readProjectConfiguration,
	Tree,
	visitNotIgnoredFiles,
} from '@nx/devkit';
import { readFileSync } from 'node:fs';
import { exit } from 'node:process';
import { Node, SyntaxKind } from 'ts-morph';
import { ContentsStore } from '../shared-utils/contents-store';
import { ConvertHostBindingGeneratorSchema } from './schema';

const CLASS_DECORATORS = ['Component', 'Directive'];

function trackContents(
	tree: Tree,
	contentsStore: ContentsStore,
	fullPath: string,
) {
	if (fullPath.endsWith('.ts')) {
		const fileContent =
			tree.read(fullPath, 'utf8') || readFileSync(fullPath, 'utf8');

		const decorators = CLASS_DECORATORS.map(
			(decoratorName) => `@${decoratorName}`,
		);

		if (!decorators.some((decorator) => fileContent.includes(decorator))) {
			logger.log(
				`[ngxtension] "${fullPath}" is not a Component nor a Directive`,
			);
			return;
		}
		if (
			fileContent.includes('@HostBinding') ||
			fileContent.includes('@HostListener')
		) {
			contentsStore.track(fullPath, fileContent);
		}
	}
}

export async function convertHostBindingGenerator(
	tree: Tree,
	options: ConvertHostBindingGeneratorSchema,
) {
	const contentsStore = new ContentsStore();
	const packageJson = readJson(tree, 'package.json');
	const angularCorePackage =
		packageJson['dependencies']?.['@angular/core'] ||
		packageJson['devDependencies']?.['@angular/core'] ||
		packageJson['peerDependencies']?.['@angular/core'];

	if (!angularCorePackage) {
		logger.error(`[ngxtension] No @angular/core detected`);
		return exit(1);
	}

	const { path, project } = options;

	if (path && project) {
		logger.error(
			`[ngxtension] Cannot pass both "path" and "project" to convertHostBinding`,
		);
		return exit(1);
	}

	/** Track contents in the store */
	if (path) {
		if (!tree.exists(path)) {
			logger.error(`[ngxtension] "${path}" does not exist`);
			return exit(1);
		}

		trackContents(tree, contentsStore, path);
	} else if (project) {
		try {
			const projectConfiguration = readProjectConfiguration(tree, project);

			if (!projectConfiguration) {
				throw `"${project}" project not found`;
			}

			visitNotIgnoredFiles(tree, projectConfiguration.root, (path) => {
				trackContents(tree, contentsStore, path);
			});
		} catch (err) {
			logger.error(`[ngxtension] ${err}`);
			return;
		}
	} else {
		const projects = getProjects(tree);
		for (const project of projects.values()) {
			visitNotIgnoredFiles(tree, project.root, (path) => {
				trackContents(tree, contentsStore, path);
			});
		}
	}
	/** end Track contents in the store */

	for (const { path: sourcePath } of contentsStore.collection) {
		const sourceFile = contentsStore.project.getSourceFile(sourcePath);
		addHostProperty(sourceFile);
		removeHostBindingOrHostListenerImport(sourceFile);
		tree.write(sourcePath, sourceFile.getFullText());
	}
}

const removeHostBindingOrHostListenerImport = (sourceFile) => {
	const packageDir = '@angular/core';
	const foundImports = sourceFile
		.getImportDeclaration(
			(importDeclaration) =>
				importDeclaration.getModuleSpecifierValue() === packageDir,
		)
		.getNamedImports()
		.filter(
			(namedImport) =>
				namedImport.getName() === 'HostBinding' ||
				namedImport.getName() === 'HostListener',
		);

	if (foundImports.length) {
		foundImports.forEach((foundImport) => foundImport.remove());
	}
};

const addHostProperty = (sourceFile) => {
	sourceFile.getClasses().forEach((klass) => {
		const decorator = klass.getDecorator((decoratorDecl) =>
			CLASS_DECORATORS.includes(decoratorDecl.getName()),
		);
		if (!decorator) {
			return;
		}
		const hostBindings: Record<string, string> = {};
		const hostListeners: Record<string, string> = {};

		const warnIfDuplicate = (
			hostProperties: Record<string, string>,
			key: string,
			nextValue: string,
		) => {
			if (key in hostProperties) {
				logger.warn(
					`[ngxtension] ${klass.getName()} in ${sourceFile.getFilePath()} uses the host key ${key} on more than one member. Only the last one (${nextValue}) is kept and ${hostProperties[key]} is dropped, please merge them by hand.`,
				);
			}
		};

		const processHostDecorators = (elements, hostBindings, hostListeners) => {
			elements.forEach((element) => {
				const hostBindingDecorator = element.getDecorator('HostBinding');
				if (hostBindingDecorator) {
					const argument = hostBindingDecorator.getArguments()[0];
					const binding = argument
						? getHostBindingKey(argument.getText())
						: element.getName();

					const value = isMethodDeclaration(element)
						? `'${element.getName()}()'`
						: `'${element.getName()}'`;
					warnIfDuplicate(hostBindings, binding, value);
					hostBindings[binding] = value;
					/** Remove the HostBinding decorator */
					hostBindingDecorator.remove();
				}

				const hostListenerDecorator = element.getDecorator('HostListener');
				if (hostListenerDecorator) {
					const [event, ...args] = hostListenerDecorator.getArguments();
					const binding = getHostListenerKey(event.getText());
					const value =
						args.length && element.getParameters().length
							? `'${element.getName()}(${args.map((arg) => arg.getText().replace(/^\['|'\]$/g, '')).join(', ')})'`
							: `'${element.getName()}()'`;
					warnIfDuplicate(hostListeners, binding, value);
					hostListeners[binding] = value;

					/** Remove the HostListener decorator */
					hostListenerDecorator.remove();
				}
			});
		};

		const processProperties = () => {
			processHostDecorators(klass.getProperties(), hostBindings, hostListeners);
		};

		const processGetters = () => {
			processHostDecorators(
				klass.getGetAccessors(),
				hostBindings,
				hostListeners,
			);
		};

		const processMethods = () => {
			processHostDecorators(klass.getMethods(), hostBindings, hostListeners);
		};

		processProperties();
		processGetters();
		processMethods();

		const resolveHostProperties = (hostProperties: Record<string, string>) => {
			if (Object.keys(hostProperties).length > 0) {
				// If no decorator arguments exist, add an empty object literal
				if (decorator.getArguments().length === 0) {
					decorator.addArgument('{}');
				}

				const configObject = decorator.getArguments()[0];
				const hostProperty = configObject.getProperty('host');

				if (hostProperty) {
					const existingHostBindings = hostProperty.getInitializerIfKindOrThrow(
						SyntaxKind.ObjectLiteralExpression,
					);
					Object.entries(hostProperties).forEach(([key, value]) => {
						const normalizedKey = removeQuotes(key);
						const existingProperty = existingHostBindings
							.getProperties()
							.find(
								(prop) =>
									Node.isPropertyAssignment(prop) &&
									removeQuotes(prop.getName()) === normalizedKey,
							);

						if (
							existingProperty &&
							Node.isPropertyAssignment(existingProperty)
						) {
							logger.warn(
								`[ngxtension] ${klass.getName()} in ${sourceFile.getFilePath()} already defines the host key ${key} (${existingProperty.getInitializer()?.getText()}). Replacing it with ${value}, please merge them by hand.`,
							);
							existingProperty.setInitializer(value);
						} else {
							existingHostBindings.addPropertyAssignment({
								name: key,
								initializer: value,
							});
						}
					});
				} else {
					configObject.addPropertyAssignment({
						name: 'host',
						initializer: `{ ${Object.entries(hostProperties)
							.map(([key, value]) => `${key}: ${value}`)
							.join(', ')} }`,
					});
				}
			}
		};

		const resolveHostBindings = (hostBindings) => {
			resolveHostProperties(hostBindings);
		};

		const resolveHostListeners = (hostListeners) => {
			resolveHostProperties(hostListeners);
		};

		resolveHostBindings(hostBindings);
		resolveHostListeners(hostListeners);
	});
};

const getHostBindingKey = (hostBinding: string) => {
	return `'[${removeQuotes(hostBinding)}]'`;
};

const getHostListenerKey = (hostListener: string) => {
	return `'(${removeQuotes(hostListener)})'`;
};

function removeQuotes(str: string) {
	return str.replace(/['"]/g, '');
}

function isMethodDeclaration(node) {
	return node.getKindName() === 'MethodDeclaration';
}

export default convertHostBindingGenerator;
