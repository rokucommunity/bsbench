import { AALiteralExpression, AAMemberExpression, AfterAddFileEvent, AfterValidateProgramEvent, AnnotationExpression, ArrayLiteralExpression, AssignmentStatement, BeforeBuildProgramEvent, BeforeValidateFileEvent, BrsFile, BrsTranspileState, BscFile, CompilerPlugin, ConstStatement, DiagnosticSeverity, Editor, Expression, ForStatement, FunctionParameterExpression, FunctionStatement, NamespaceStatement, ParseMode, Parser, Program, ReturnStatement, TokenKind, TypeExpression, WalkMode, XmlFile, createIdentifier, createSGScript, createToken, createVariableExpression, createVisitor, isAALiteralExpression, isAAMemberExpression, isArrayLiteralExpression, isBrsFile, isConstStatement, isFunctionStatement, isNamespaceStatement, isTemplateStringExpression, isVariableExpression, isXmlFile } from "brighterscript";
import { SourceNode } from 'source-map';
import * as fs from 'fs';
import * as path from 'path';
import { Catalog, CatalogSuite, CURRENT_CATALOG_SCHEMA_VERSION, computeCatalogHash, hash, normalizeCode, toKey } from './results/schema';

/**
 * Options passed to the plugin through the bsconfig (`bsbenchOptions`). All optional.
 */
export interface BsBenchOptions {
    only?: string[];
    threads?: string[];
    microseconds?: boolean;
    /** Unique id for this run. Printed with every result so the runner can ignore output from stale runs */
    runId?: string;
    /** Where to write the benchmark catalog (names, keys, source code). Defaults to `<cwd>/out/bsbench-catalog.json` */
    catalogPath?: string;
}

class BsBenchPlugin implements CompilerPlugin {
    name = 'bsbench';

    // Maps suiteName -> generated leaf component name, populated in afterValidateProgram
    private generatedComponentNames = new Map<string, string>();
    // XML dest paths of all generated d1 (root) components, for injectSuiteImports
    private generatedRootXmlPaths: string[] = [];

    afterAddFile(event: AfterAddFileEvent<BscFile>) {
        if (isBrsFile(event.file)) {
            for (const suite of this.findSuites(event.file)) {
                //inject a `variant` parameter
                this.findFunction(suite, 'setup')?.func.parameters.push(new FunctionParameterExpression({
                    name: createIdentifier('variant')
                }));
                //inject a `variant` parameter
                this.findFunction(suite, 'teardown')?.func.parameters.push(new FunctionParameterExpression({
                    name: createIdentifier('variant')
                }));

                const tests = this.findTests(suite);
                for (let i = 0; i < tests.length; i++) {
                    const test = tests[i];
                    //if the function is named `_`, give it an auto-generated name instead to prevent collisions
                    if (test.functionStatement.tokens.name.text === '_') {
                        test.functionStatement.tokens.name.text = `test${i}`;
                    }
                    //inject a `variant` parameter
                    test.functionStatement.func.parameters.push(new FunctionParameterExpression({
                        name: createIdentifier('variant')
                    }));
                }
            }
        }
    }

    beforeValidateFile(event: BeforeValidateFileEvent) {
        for (const suite of this.findSuites(event.file)) {
            //test keys are the stable identity of a test in stored results, so they must be unique within the suite
            const seenKeys = new Map<string, string>();
            for (const test of this.findTests(suite)) {
                for (const key of [test.key, ...test.aliases]) {
                    if (!key) {
                        event.program.diagnostics.register({
                            location: test.annotation.location,
                            severity: DiagnosticSeverity.Error,
                            code: 'bsbench-empty-key',
                            message: `Test name "${test.name}" produces an empty key. Use letters or numbers in the name, or set an explicit key: @test({ name: "...", key: "..." })`
                        });
                    } else if (seenKeys.has(key)) {
                        event.program.diagnostics.register({
                            location: test.annotation.location,
                            severity: DiagnosticSeverity.Error,
                            code: 'bsbench-duplicate-key',
                            message: `Test "${test.name}" has key "${key}", which is already used by test "${seenKeys.get(key)}" in suite "${suite.name}". Rename one of them or set an explicit key: @test({ name: "...", key: "..." })`
                        });
                    } else {
                        seenKeys.set(key, test.name);
                    }
                }
            }
            //case/approach tagging: approaches are compared within each case, so a suite is either all tagged or not at all
            const tests = this.findTests(suite);
            const tagged = tests.filter(t => t.case !== undefined || t.approach !== undefined);
            if (tagged.length > 0) {
                for (const test of tests) {
                    if (test.baseline) {
                        continue;
                    }
                    if (test.case === undefined || test.approach === undefined) {
                        event.program.diagnostics.register({
                            location: test.annotation.location,
                            severity: DiagnosticSeverity.Warning,
                            code: 'bsbench-partial-case',
                            message: `Other tests in suite "${suite.name}" use case/approach, so this one needs both too: @test({ case: "...", approach: "..." }) (or mark it baseline: true)`
                        });
                    }
                }
                const approachesByCase = new Map<string, Set<string>>();
                for (const test of tagged.filter(t => t.case !== undefined && t.approach !== undefined)) {
                    approachesByCase.set(test.case, (approachesByCase.get(test.case) ?? new Set()).add(test.approach));
                }
                for (const [caseName, approaches] of approachesByCase) {
                    if (approaches.size < 2) {
                        event.program.diagnostics.register({
                            location: suite.annotation.location,
                            severity: DiagnosticSeverity.Warning,
                            code: 'bsbench-single-approach-case',
                            message: `Case "${caseName}" in suite "${suite.name}" has only one approach ("${[...approaches][0]}"), so there's nothing to compare it with`
                        });
                    }
                }
            }
            for (const test of tests) {
                if (test.threads) {
                    const unknown = test.threads.filter(t => !['main', 'render', 'task'].includes(t));
                    const outsideSuite = test.threads.filter(t => !unknown.includes(t) && !suite.config.supportedThreads.includes(t));
                    if (unknown.length > 0 || test.threads.length === 0) {
                        event.program.diagnostics.register({
                            location: test.annotation.location,
                            severity: DiagnosticSeverity.Error,
                            code: 'bsbench-unknown-thread',
                            message: `Test "${test.name}" has threads ${JSON.stringify(test.threads)}. Use one or more of "main", "render" and "task"`
                        });
                    } else if (outsideSuite.length > 0) {
                        event.program.diagnostics.register({
                            location: test.annotation.location,
                            severity: DiagnosticSeverity.Warning,
                            code: 'bsbench-thread-outside-suite',
                            message: `Test "${test.name}" lists ${outsideSuite.map(t => `"${t}"`).join(', ')}, but suite "${suite.name}" doesn't run there (supportedThreads: ${JSON.stringify(suite.config.supportedThreads)}), so it won't run there either`
                        });
                    }
                }
            }
            for (const test of tests) {
                const userParams = test.functionStatement.func.parameters.filter(p => !!p.location?.uri);
                if (userParams.length > 0) {
                    event.program.diagnostics.register({
                        location: userParams[0].location,
                        severity: DiagnosticSeverity.Error,
                        code: 'bsbench-test-params',
                        message: `@test functions may not define parameters`
                    });
                }
            }
        }

        //add all the setup variables to each method in the suite
        for (const suite of this.findSuites(event.file)) {
            const setupFunction = this.findFunction(suite, 'setup');
            //if there's no setup method, skip this suite
            if (!setupFunction) {
                continue;
            }

            for (const test of this.findTests(suite)) {
                //skip adding setup symbols to itself
                if (test.functionStatement === setupFunction) {
                    continue;
                }
                //add every variable from the setup method to this method
                test.functionStatement.func.body.getSymbolTable().addSibling(
                    setupFunction.func.body.getSymbolTable()
                );
            }
        }
    }

    afterValidateProgram(event: AfterValidateProgramEvent) {
        this.generatedComponentNames.clear();
        this.generatedRootXmlPaths = [];
        for (const file of Object.values(event.program.files) as BscFile[]) {
            for (const suite of this.findSuites(file)) {
                const setupFunction = this.findFunction(suite, 'setup');
                if (setupFunction) {
                    for (const test of this.findTests(suite)) {
                        if (test.functionStatement === setupFunction) {
                            continue;
                        }
                        test.functionStatement.func.body.getSymbolTable().addSibling(
                            setupFunction.func.body.getSymbolTable()
                        );
                    }
                }

                const { componentExtends, depth } = suite.config ?? {};
                if (!componentExtends || !depth || depth < 1) {
                    continue;
                }
                const slug = suite.name.replace(/[^a-zA-Z0-9]/g, '_');
                let parentName = componentExtends;
                for (let i = 1; i <= depth; i++) {
                    const componentName = `__bsbench_${slug}_d${i}`;
                    const xmlPath = `components/bsbench_generated/${componentName}.xml`;
                    if (i === 1) {
                        // d1 gets the runTest interface + companion script; suite scripts injected later by injectSuiteImports.
                        const xml = `
                            <component name="${componentName}" extends="${parentName}">
                                <script type="text/brightscript" uri="pkg:/source/bsbench.bs" />
                                <interface>
                                    <function name="runRenderThreadTest" />
                                </interface>
                            </component>`.trim()
                        event.program.setFile(xmlPath, xml);
                        this.generatedRootXmlPaths.push(xmlPath);
                    } else {
                        const xml = `<component name="${componentName}" extends="${parentName}">\n</component>\n`;
                        event.program.setFile(xmlPath, xml);
                    }
                    parentName = componentName;
                }
                this.generatedComponentNames.set(suite.name, parentName);
            }
        }
    }

    beforeBuildProgram(event: BeforeBuildProgramEvent) {
        const allSuites: Suite[] = [];
        //find every suite class
        for (const file of Object.values(event.program.files)) {
            if (!isBrsFile(file)) {
                continue;
            }

            for (const suite of this.findSuites(file)) {
                allSuites.push(suite);
            }
        }

        //the catalog reads the original source text, so it must be built before prepareSuite rewrites the AST
        this.writeCatalog(event.program, allSuites);

        for (const suite of allSuites) {
            this.prepareSuite(event.editor, suite);
        }

        this.applyGeneratedComponentNames(allSuites);
        this.injectSuiteData(event, allSuites);
        this.injectSuiteImports(event, allSuites);
    }

    private getOptions(program: Program): BsBenchOptions {
        return (program.options as any)?.bsbenchOptions ?? {};
    }

    /**
     * Write a JSON catalog of every suite: stable keys, display names, aliases, and the source code of
     * setup/test/teardown. Results reference the catalog by hash so the code doesn't need to be stored per-run.
     */
    private writeCatalog(program: Program, allSuites: Suite[]) {
        const cwd = program.options.cwd ?? process.cwd();
        const catalogPath = this.getOptions(program).catalogPath ?? path.join(cwd, 'out', 'bsbench-catalog.json');
        const catalog = this.buildCatalog(allSuites, cwd);
        fs.mkdirSync(path.dirname(catalogPath), { recursive: true });
        fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 4));
    }

    public buildCatalog(allSuites: Suite[], cwd: string): Catalog {
        const suites = allSuites
            .map(suite => this.buildCatalogSuite(suite, cwd))
            .sort((a, b) => a.key.localeCompare(b.key));
        const catalog: Catalog = {
            kind: 'bsbench-catalog',
            schemaVersion: CURRENT_CATALOG_SCHEMA_VERSION,
            hash: undefined,
            suites: suites
        };
        catalog.hash = computeCatalogHash(catalog);
        return catalog;
    }

    private buildCatalogSuite(suite: Suite, cwd: string): CatalogSuite {
        const setupCode = this.getFunctionBodyText(suite, this.findFunction(suite, 'setup'));
        const teardownCode = this.getFunctionBodyText(suite, this.findFunction(suite, 'teardown'));
        const helperCode = this.getHelperCode(suite);
        const variants = this.getVariants(suite).map(v => this.getVariantInfo(suite, v));
        return {
            key: suite.key,
            name: suite.name,
            aliases: suite.aliases,
            title: typeof suite.config.title === 'string' ? suite.config.title.replace(/""/g, '"') : undefined,
            description: typeof suite.config.description === 'string' ? suite.config.description.replace(/""/g, '"') : undefined,
            category: typeof suite.config.category === 'string' ? suite.config.category : undefined,
            question: typeof suite.config.question === 'string' ? suite.config.question.replace(/""/g, '"') : undefined,
            article: this.getArticle(suite),
            runtime: 'brightscript',
            file: path.relative(cwd, suite.file.srcPath).replace(/\\/g, '/'),
            threads: suite.config.supportedThreads,
            componentExtends: suite.config.componentExtends,
            depth: suite.config.depth,
            setupCode: setupCode,
            teardownCode: teardownCode,
            helperCode: helperCode,
            variants: variants.map(v => ({ key: v.key, name: v.name, values: v.values })),
            tests: this.findTests(suite).map(test => {
                const code = this.getFunctionBodyText(suite, test.functionStatement);
                return {
                    key: test.key,
                    name: test.name,
                    aliases: test.aliases,
                    description: test.description,
                    baseline: test.baseline,
                    common: test.common,
                    case: test.case,
                    approach: test.approach,
                    snippet: test.snippet,
                    threads: test.threads ? suite.config.supportedThreads.filter(t => test.threads.includes(t)) : undefined,
                    code: code,
                    codeHash: hash([
                        normalizeCode(setupCode),
                        normalizeCode(code),
                        normalizeCode(teardownCode),
                        //variant values are part of what gets measured
                        JSON.stringify(variants.map(v => v.values)),
                        suite.config.componentExtends ?? '',
                        suite.config.depth ?? '',
                        //only when there are helpers, so suites without any keep the hashes they already have
                        ...(helperCode ? [normalizeCode(helperCode)] : [])
                    ].join('\n---\n'))
                };
            })
        };
    }

    /**
     * The comment block directly above a suite's annotations, as markdown. This is where a suite's longer write-up goes:
     * ```
     * ' Template strings are transpiled to concatenation, so...
     * '
     * ' ## When it matters
     * @suite({ category: "strings", description: "..." })
     * namespace StringConcatenation
     * ```
     */
    private getArticle(suite: Suite) {
        const lines = suite.file.fileContents.split(/\r?\n/);
        const collected: string[] = [];
        for (let i = suite.annotation.location.range.start.line - 1; i >= 0; i--) {
            const match = /^\s*(?:'|rem\b)(.*)$/i.exec(lines[i]);
            if (!match || /^\s*bs:/i.test(match[1])) {
                break;
            }
            collected.unshift(match[1].replace(/^ /, ''));
        }
        const text = collected.join('\n').trim();
        return text || undefined;
    }

    /**
     * The full source of the suite's other functions (not tests, `setup` or `teardown`), e.g. a function the tests call.
     * They change what a test measures, so they're part of its `codeHash`
     */
    private getHelperCode(suite: Suite) {
        const tests = new Set(this.findTests(suite).map(x => x.functionStatement));
        const lines = suite.file.fileContents.split(/\r?\n/);
        const helpers = suite.namespaceStatement.body
            .findChildren<FunctionStatement>(isFunctionStatement)
            .filter(func => !tests.has(func) && !['setup', 'teardown'].includes(func.tokens.name.text.toLowerCase()) && func.location)
            .map(func => lines.slice(func.location.range.start.line, func.location.range.end.line + 1).join('\n'));
        return helpers.join('\n\n').trim() || undefined;
    }

    /**
     * Get the original source text of a function's body (excluding the `sub`/`end sub` lines), dedented
     */
    private getFunctionBodyText(suite: Suite, func: FunctionStatement) {
        if (!func?.location) {
            return undefined;
        }
        const lines = suite.file.fileContents.split(/\r?\n/);
        const body = lines.slice(func.location.range.start.line + 1, func.location.range.end.line);
        const indent = Math.min(...body.filter(x => x.trim()).map(x => /^\s*/.exec(x)[0].length));
        return body.map(x => x.substring(isFinite(indent) ? indent : 0)).join('\n').trim() || undefined;
    }

    /**
     * Get the key, display name, and per-variable source text for one variant combination.
     * The key is the stable identity of the variant in stored results, e.g. `value=1,count=10`
     */
    private getVariantInfo(suite: Suite, variant: Record<string, Expression>) {
        const values = Object.fromEntries(
            Object.entries(variant).map(([key, value]) => {
                return [
                    key,
                    new SourceNode(
                        null,
                        null,
                        suite.file.srcPath,
                        value.transpile(new BrsTranspileState(suite.file)) as any,
                    ).toString().replace(/^"/, "'").replace(/"$/, "'")
                ];
            })
        ) as Record<string, string>;
        const keys = Object.keys(values);
        return {
            values: values,
            key: keys.map(k => `${k}=${values[k]}`).join(','),
            name: keys.length > 0 ? ' (' + keys.map(k => `${k}: ${values[k]}`).join(', ') + ')' : ''
        };
    }

    private applyGeneratedComponentNames(allSuites: Suite[]) {
        for (const suite of allSuites) {
            const leafName = this.generatedComponentNames.get(suite.name);
            if (leafName) {
                suite.config.generatedComponentName = leafName;
            }
        }
    }

    private injectSuiteImports(event: BeforeBuildProgramEvent, allSuites: Suite[]) {
        for (const xmlPath of ['components/MainScene.xml', 'components/TestTask.xml', ...this.generatedRootXmlPaths]) {
            const xmlFile = event.program.getFile<XmlFile>(xmlPath);
            if (!isXmlFile(xmlFile)) {
                continue;
            }
            const elements = xmlFile.ast.componentElement.elements;
            const alreadyImported = new Set(
                xmlFile.ast.componentElement.scriptElements.map(s => s.getAttribute('uri')?.value)
            );
            let lastScriptIdx = -1;
            for (let i = 0; i < elements.length; i++) {
                if ((elements[i] as any).tokens?.startTagName?.text?.toLowerCase() === 'script') {
                    lastScriptIdx = i;
                }
            }
            let insertIndex = lastScriptIdx + 1;
            for (const suite of allSuites) {
                const uri = 'pkg:/' + suite.file.destPath.replace(/\.bs$/, '.brs').replace(/\\/g, '/');
                if (alreadyImported.has(uri)) {
                    continue;
                }
                const script = createSGScript({ type: 'text/brightscript', uri });
                event.editor.arraySplice(elements, insertIndex++, 0, script);
                alreadyImported.add(uri);
            }
        }
    }

    private injectSuiteData(event: BeforeBuildProgramEvent, allSuites: Suite[]) {
        //add every suite constructor to the bsbench.allSuites array
        const bsbenchFile = event.program.getFile<BrsFile>('source/bsbench.bs');

        //find the allSuites array
        const allSuitesConstArray = bsbenchFile.ast.findChild<ConstStatement>((x) => {
            return isConstStatement(x) && x.name.toLowerCase() === 'allsuites';
        })?.findChild(isArrayLiteralExpression) as ArrayLiteralExpression;

        const options = this.getOptions(event.program);
        const filterPatterns: string[] = options.only ?? [];
        const threadFilter: string[] = options.threads ?? [];
        const microseconds: boolean = options.microseconds ?? false;

        // inject the usesMicroseconds const value
        this.setConstValue(event, bsbenchFile, 'usesMicroseconds', microseconds ? 'true' : 'false');
        // inject the runId const value
        this.setConstValue(event, bsbenchFile, 'runId', JSON.stringify(options.runId ?? ''));
        let atOnlySuites = allSuites.filter(x => x.namespaceStatement.annotations?.find(x => x.name.toLowerCase() === 'only'));
        let suitesToRun = atOnlySuites.length > 0 ? atOnlySuites
            : filterPatterns.length > 0 ? allSuites.filter(x => filterPatterns.some(p => new RegExp(p, 'i').test(x.name)))
                : allSuites;

        if (atOnlySuites.length > 0) {
            console.log(`[bsbench] Running ${suitesToRun.length} of ${allSuites.length} suites (@only):\n${suitesToRun.map(x => `  - ${x.name}`).join('\n')}`);
        } else if (filterPatterns.length > 0) {
            console.log(`[bsbench] Running ${suitesToRun.length} of ${allSuites.length} suites (--only: ${filterPatterns.map(p => `/${p}/i`).join(', ')}):\n${suitesToRun.map(x => `  - ${x.name}`).join('\n')}`);
        }
        if (suitesToRun.length === 0) {
            throw new Error('[bsbench] No suites matched — nothing to run');
        }
        if (allSuitesConstArray) {
            const suitesAst = suitesToRun.map(suite => {
                const variants = this.getVariants(suite);
                const threads = threadFilter.length > 0
                    ? suite.config.supportedThreads.filter(t => threadFilter.includes(t))
                    : suite.config.supportedThreads;

                // build the variants array entries: one AA per variant combination
                const variantEntries = variants.map(variant => {
                    const variantInfo = this.getVariantInfo(suite, variant);

                    // parse a placeholder AA, then replace its elements with the real expressions
                    const variantParser = Parser.parse(`v = {}`);
                    const variantAA = variantParser.ast.findChild<AALiteralExpression>(isAALiteralExpression);
                    (variantAA as any).elements = [
                        new AAMemberExpression({ key: createToken(TokenKind.StringLiteral, '__name'), value: Parser.parse(`s = ${this.toBrsStringLiteral(variantInfo.name)}`).ast.statements[0]['value'] }),
                        new AAMemberExpression({ key: createToken(TokenKind.StringLiteral, '__key'), value: Parser.parse(`s = ${this.toBrsStringLiteral(variantInfo.key)}`).ast.statements[0]['value'] }),
                        ...Object.keys(variant).map(key => new AAMemberExpression({
                            key: createToken(TokenKind.StringLiteral, key),
                            value: variant[key]
                        }))
                    ];
                    return (variantParser.ast.statements[0] as AssignmentStatement).value;
                });

                const componentNameField = suite.config.generatedComponentName
                    ? `componentName: "${suite.config.generatedComponentName}",`
                    : '';
                const code = `
                    aa = {
                        name: "${suite.name}",
                        key: "${suite.key}",
                        ${componentNameField}
                        allowedThreads: [${threads.map(t => `"${t}"`).join(', ')}],
                        variants: [],
                        tests: [
                            ${this.findTests(suite).map((test) => `{
                                name: ${this.toBrsString(test.name)}
                                key: "${test.key}"
                                suiteKey: "${suite.key}"
                                ${test.threads ? `threads: [${test.threads.map(t => `"${t}"`).join(', ')}]` : ''}
                                func: ${test.functionName}
                                ${test.firmware ? `firmware: {
                                    range: ${this.toBrsString(test.firmware.range)}
                                    comparators: [${test.firmware.comparators.map(c => `{ op: "${c.op}", version: [${c.version.join(', ')}] }`).join(', ')}]
                                }` : ''}
                            }`).join(', ')}
                        ]
                    }
                `;
                const parser = Parser.parse(code);
                if (parser.diagnostics.length > 0) {
                    throw new Error('Failed to parse suite data: \n' + parser.diagnostics.map(x => x.message).join('\n') + '\nRaw code: \n' + code);
                }
                // replace the empty variants array with the real variant expressions
                const suiteAA = parser.ast.findChild<AALiteralExpression>(isAALiteralExpression);
                event.editor.arrayPush((this.getAAValue(suiteAA, 'variants') as ArrayLiteralExpression).elements, ...variantEntries);

                return (parser.ast.statements[0] as AssignmentStatement).value;
            });

            //push suite data to the allSuites array
            event.editor.arrayPush(allSuitesConstArray.elements, ...suitesAst);
        }
    }

    private setConstValue(event: BeforeBuildProgramEvent, file: BrsFile, name: string, valueCode: string) {
        const constStatement = file.ast.findChild<ConstStatement>((x) => {
            return isConstStatement(x) && x.name.toLowerCase() === name.toLowerCase();
        });
        if (constStatement) {
            const expr = (Parser.parse(`x = ${valueCode}`).ast.statements[0] as AssignmentStatement).value;
            event.editor.setProperty(constStatement, 'value', expr);
        }
    }

    /**
     * Wrap a single-line string in BrightScript quotes, escaping embedded quotes (`"` -> `""`)
     */
    private toBrsStringLiteral(text: string) {
        return '"' + (text ?? '').replace(/"/g, '""') + '"';
    }

    /**
     * Convert a string to a brightscript-safe string (including the leading and trailing quotemarks).
     * This will escape quotes, encode newline chars, etc
     */
    private toBrsString(text: string) {
        const parser = Parser.parse(`s = \`${text}\``);
        const chunks = parser.ast.findChild(isTemplateStringExpression).transpile(
            new BrsTranspileState(
                new BrsFile({ srcPath: '', destPath: '', program: new Program({}) })
            )
        );
        const result = new SourceNode(null, null, null, chunks as any).toString();
        return result;
    }

    /**
     * Build a unique list of all variant combinations. If no variants were provided,
     * return a single empty object so we at least have one entry
     * @param suite
     */
    private getVariants(suite: Suite) {
        // Start with an initial list containing an empty object
        let currentCombinations: Array<Record<string, Expression>> = [{}];

        // Process each key in the variant map
        for (const key of Object.keys(suite.config.variants)) {
            const newCombinations: any[] = [];

            // For each existing combination, expand it with each value from the current key's array
            for (const combination of currentCombinations) {
                for (const value of suite.config.variants[key]) {
                    // Create a new combination by copying the existing one and adding the new key-value pair
                    const newCombination = { ...combination, [key]: value };
                    newCombinations.push(newCombination);
                }
            }

            // Replace the current combinations with the newly expanded list
            currentCombinations = newCombinations;
        }
        return currentCombinations;
    }

    /**
     * Find all suite classes in the file
     * @param file
     * @returns
     */
    private findSuites(file: BscFile): Suite[] {
        if (!isBrsFile(file)) {
            return []
        }
        return file.ast.findChildren<NamespaceStatement>((node) => {
            return isNamespaceStatement(node) && !!node.annotations?.find(x => x.name.toLowerCase() === 'suite');
        }).map(x => {
            try {
                const suiteAnnotation = x.annotations?.find(x => x.name.toLowerCase() === 'suite');
                const arg0 = suiteAnnotation.getArguments()[0];
                const config = (typeof arg0 === 'object' && arg0 ? arg0 : {}) as any;

                const name = this.getNameFromAnnotation(x);
                const suite: Suite = {
                    annotation: suiteAnnotation,
                    namespaceStatement: x,
                    config: config,
                    name: name,
                    key: typeof config.key === 'string' ? toKey(config.key) : toKey(name),
                    aliases: this.toKeyArray(config.aliases),
                    file: file as BrsFile
                };

                //transform the variants object to contain the original expressions for each variant
                const annotationAA = suiteAnnotation.call.args[0] as AALiteralExpression;
                const variants = this.getAAValue(annotationAA, 'variants');
                if (isAALiteralExpression(variants)) {
                    suite.config.variants = {};
                    for (const element of variants.elements.filter(isAAMemberExpression)) {
                        const key = element.tokens.key.text;
                        const value = element.value;

                        suite.config.variants[key] = [];

                        if (isArrayLiteralExpression(value)) {
                            for (const item of value.elements) {
                                suite.config.variants[key].push(item);
                            }
                        } else {
                            console.error('Unsupported variant type');
                        }
                    }
                }

                suite.config.variants ??= {};

                //parse supportedThreads from annotation, default to all three
                const supportedThreadsArg = this.getAAValue(annotationAA, 'supportedThreads');
                if (isArrayLiteralExpression(supportedThreadsArg)) {
                    suite.config.supportedThreads = supportedThreadsArg.elements.map(e => {
                        return new SourceNode(null, null, suite.file.srcPath, e.transpile(new BrsTranspileState(suite.file)) as any).toString().replace(/^["']|["']$/g, '');
                    });
                } else {
                    suite.config.supportedThreads = ['main', 'render', 'task'];
                }

                //parse componentExtends and depth from annotation
                const componentExtendsArg = this.getAAValue(annotationAA, 'componentExtends');
                if (componentExtendsArg) {
                    suite.config.componentExtends = new SourceNode(null, null, suite.file.srcPath, componentExtendsArg.transpile(new BrsTranspileState(suite.file)) as any).toString().replace(/^["']|["']$/g, '');
                }
                const depthArg = this.getAAValue(annotationAA, 'depth');
                if (depthArg) {
                    suite.config.depth = parseInt(new SourceNode(null, null, suite.file.srcPath, depthArg.transpile(new BrsTranspileState(suite.file)) as any).toString(), 10);
                }

                return suite;
            } catch (e) {
                console.log(e);
            }
        });
    }

    private toKeyArray(value: unknown): string[] {
        if (typeof value === 'string') {
            value = [value];
        }
        return Array.isArray(value) ? value.filter(x => typeof x === 'string').map(x => toKey(x)).filter(x => !!x) : [];
    }

    /**
     * The value of a plain `key: value` member of an AA literal (spreads and `[computed]: keys` are skipped)
     */
    private getAAValue(aa: AALiteralExpression | undefined, key: string) {
        return aa?.elements?.filter(isAAMemberExpression).find(x => x.tokens.key.text === key)?.value;
    }

    //find the `setup` method in the suite (if there is one)
    private findFunction(suite: Suite, name: string) {
        return suite.namespaceStatement.findChild<FunctionStatement>(x => isFunctionStatement(x) && x.tokens.name.text.toLowerCase() === name.toLowerCase());
    }

    private getNameFromAnnotation(node: FunctionStatement | NamespaceStatement) {
        const annotation = node.annotations?.find(x => x.name.toLowerCase() === 'test');
        const arg0 = annotation?.getArguments()[0] as string | Record<string, any> | undefined;
        let result = '';
        //get the name of the test (either the string from the `@test` annotation or the function name)
        if (typeof arg0 === 'string') {
            //annotation args keep BrightScript's quote escaping (`""`), so unescape it
            result = arg0.replace(/""/g, '"');
        } else if (typeof arg0?.name === 'string') {
            result = arg0.name.replace(/""/g, '"');
        } else if (typeof arg0?.case === 'string' && typeof arg0?.approach === 'string') {
            //@test({ case: "2 elements", approach: "push" }) is named "2 elements: push"
            result = `${arg0.case}: ${arg0.approach}`.replace(/""/g, '"');
        } else {
            result = node.getName(ParseMode.BrightScript);
        }
        return result;
    }

    /**
     * Parse the Roku OS range from a `@test({ firmware: ">=15.3" })` annotation. The range is one or more
     * space-separated comparators that must all match, e.g. `">=12.0 <15.3"`. Supported operators: `>=`, `<=`, `>`, `<`, `=`
     * (no operator means `=`). Versions are `major[.minor[.revision]]`; missing parts count as 0.
     */
    private getFirmwareFromAnnotation(annotation: AnnotationExpression | undefined): FirmwareRange | undefined {
        const arg0 = annotation?.getArguments()[0] as Record<string, any> | undefined;
        const range = arg0?.firmware;
        if (range === undefined) {
            return undefined;
        }
        if (typeof range !== 'string' || range.trim() === '') {
            throw new Error(`@test "firmware" must be a non-empty version range string like ">=15.3"`);
        }
        const tokens = range.trim().replace(/(>=|<=|>|<|=)\s+/g, '$1').split(/\s+/);
        const comparators = tokens.map(token => {
            const match = /^(>=|<=|>|<|=)?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(token);
            if (!match) {
                throw new Error(`@test firmware range "${range}" has an invalid comparator "${token}". Expected something like ">=15.3"`);
            }
            return {
                op: match[1] ?? '=',
                version: [match[2], match[3], match[4]].map(x => parseInt(x ?? '0'))
            };
        });
        return { range: range.trim(), comparators: comparators };
    }

    private findTests(suite: Suite) {
        return suite.namespaceStatement.body
            .findChildren<FunctionStatement>(isFunctionStatement)
            .map(func => {
                const annotation = func.annotations?.find(x => x.name.toLowerCase() === 'test');
                const arg0 = annotation?.getArguments(false)[0] as string | Record<string, any> | undefined;
                const config = typeof arg0 === 'object' && arg0 ? arg0 : {};
                const name = this.getNameFromAnnotation(func);

                return {
                    functionStatement: func,
                    annotation: annotation,
                    name: name,
                    key: typeof config.key === 'string' ? toKey(config.key) : toKey(name),
                    aliases: this.toKeyArray(config.aliases),
                    description: typeof config.description === 'string' ? config.description.replace(/""/g, '"') : undefined,
                    baseline: config.baseline === true ? true : undefined,
                    common: config.common === true ? true : undefined,
                    snippet: typeof config.snippet === 'string' ? config.snippet.replace(/""/g, '"') : undefined,
                    case: typeof config.case === 'string' ? config.case.replace(/""/g, '"') : undefined,
                    approach: typeof config.approach === 'string' ? config.approach.replace(/""/g, '"') : undefined,
                    //@test({ threads: ["main", "task"] }): only run this test on these threads (within the suite's own)
                    threads: Array.isArray(config.threads)
                        ? (config.threads as unknown[]).filter((t): t is string => typeof t === 'string').map(t => t.toLowerCase())
                        : undefined,
                    //@test({ firmware: ">=15.3" }): only run this test on devices whose Roku OS version is in the range
                    firmware: this.getFirmwareFromAnnotation(annotation),
                    functionName: func.getName(ParseMode.BrightScript)
                }
            })
            //discard any functions that don't have a `@test` annotation
            .filter(x => !!x.annotation);
    }

    private prepareSuite(editor: Editor, suite: Suite) {
        const setupFunction = this.findFunction(suite, 'setup');
        //get the body of the `setup()` method
        const teardownFunction = this.findFunction(suite, 'teardown');


        //transform every benchmark method
        for (const test of this.findTests(suite)) {
            //skip the setup and teardown methods
            if ([setupFunction, teardownFunction].includes(test.functionStatement)) {
                continue;
            }

            //remove all function parameters and inject the `iterations` param
            editor.arraySplice(
                test.functionStatement.func.parameters,
                0,
                test.functionStatement.func.parameters.length,
                //add the `iterations` parameter
                new FunctionParameterExpression({
                    name: createIdentifier('iterations')
                }),
                //add the `variant` parameter
                new FunctionParameterExpression({
                    name: createIdentifier('variant')
                }),
            );

            //tests return their timing, so a `sub` test must become a `function` (Roku won't compile `return x` in a sub)
            editor.setProperty(test.functionStatement.func.tokens, 'functionType', createToken(TokenKind.Function, 'function'));
            editor.setProperty(test.functionStatement.func.tokens, 'endFunctionType', createToken(TokenKind.EndFunction, 'end function'));
            editor.setProperty(test.functionStatement.func, 'returnTypeExpression', new TypeExpression({
                expression: createVariableExpression('dynamic')
            }));

            //wrap the entire body of the function in a for loop
            const forLoop = Parser.parse('for __bsbench_i = 0 to iterations - 1\nend for').ast.statements[0] as ForStatement;
            editor.setProperty(forLoop.body, 'statements', test.functionStatement.func.body.statements);
            editor.setProperty(test.functionStatement.func.body, 'statements', [forLoop]);

            //insert timespan immediately before the loop; Mark() is called automatically on creation
            const startTimeAssignment = Parser.parse(`__benchmarkTimeSpan = CreateObject("roTimeSpan")`).ast.statements[0] as AssignmentStatement;
            editor.arrayUnshift(test.functionStatement.func.body.statements, startTimeAssignment);

            //capture elapsed microseconds after the loop
            const endTimeAssignment = Parser.parse(`__benchmarkElapsedMicroseconds = __benchmarkTimeSpan.TotalMicroseconds()`).ast.statements[0] as AssignmentStatement;
            editor.arrayPush(test.functionStatement.func.body.statements, endTimeAssignment);

            //prepend the setup body to the top of the function body
            if (setupFunction) {
                editor.arrayUnshift(
                    test.functionStatement.func.body.statements,
                    ...setupFunction.func.body.statements
                );
            }

            //append the setup body to the top of the function body
            if (teardownFunction) {
                editor.arrayPush(
                    test.functionStatement.func.body.statements,
                    ...teardownFunction.func.body.statements
                );
            }

            //suppress unused variable warnings for all locals and parameters in this function.
            //collect every variable name assigned anywhere in the function body, plus all parameters
            const assignedNames = new Set<string>();
            test.functionStatement.func.body.walk(createVisitor({
                AssignmentStatement: (node) => { assignedNames.add(node.tokens.name.text); },
                CatchStatement: (node) => {
                    if (isVariableExpression(node.exceptionVariableExpression)) {
                        assignedNames.add(node.exceptionVariableExpression.tokens.name.text);
                    }
                }
            }), { walkMode: WalkMode.visitStatements });
            for (const param of test.functionStatement.func.parameters) {
                assignedNames.add(param.tokens.name.text);
            }
            //remove bsbench-internal vars that don't need suppression
            assignedNames.delete('__bsbench_i');
            assignedNames.delete('__benchmarkTimeSpan');
            assignedNames.delete('__benchmarkElapsedMicroseconds');
            if (assignedNames.size > 0) {
                const suppressStatement = Parser.parse(
                    `__bsbench_suppressVarWarnings = [${[...assignedNames].join(', ')}]`
                ).ast.statements[0] as AssignmentStatement;
                editor.arrayPush(test.functionStatement.func.body.statements, suppressStatement);
            }

            //append a statement that returns the test results
            const returnStatement = Parser.parse(`return {
                elapsedMicroseconds: __benchmarkElapsedMicroseconds
                iterations: iterations
                name: "${test.name}"
                suiteName: "${suite.name}"
            }`).ast.statements[0] as ReturnStatement;
            editor.arrayPush(test.functionStatement.func.body.statements, returnStatement);
        }

        //remove setup/teardown from the output — they've been inlined into each test
        //and emitting them standalone only produces unused variable warnings
        const stmts = suite.namespaceStatement.body.statements;
        if (setupFunction) {
            const idx = stmts.indexOf(setupFunction);
            if (idx >= 0) { editor.arraySplice(stmts, idx, 1); }
        }
        if (teardownFunction) {
            const idx = stmts.indexOf(teardownFunction);
            if (idx >= 0) { editor.arraySplice(stmts, idx, 1); }
        }
    }
}

interface FirmwareRange {
    /**
     * The range as written in the annotation, used in the skip message
     */
    range: string;
    /**
     * Every comparator must match the device's Roku OS version for the test to run
     */
    comparators: Array<{ op: string; version: number[] }>;
}

interface Suite {
    name: string;
    /** Stable key used to identify this suite in stored results. Defaults to the kebab-cased name */
    key: string;
    /** Former keys of this suite (from `@suite({ aliases: [...] })`), so renamed suites keep their history */
    aliases: string[];
    namespaceStatement: NamespaceStatement;
    /** the `@suite()` annotation */
    annotation: AnnotationExpression;
    /**
     * The configuration for this suite
     */
    config?: {
        /**
         * Every entry is the name of a local variable, with an array of values (each value is one variant of the benchmark suite)
         */
        variants: Record<string, Expression[]>;
        /**
         * The threads this suite should run on. Defaults to ["main", "render", "task"]
         */
        supportedThreads: string[];
        /**
         * The SGNode type this suite's component should extend (e.g. "Group"). When set alongside `depth`,
         * a chain of generated components is created and the suite runs inside the leaf.
         */
        componentExtends?: string;
        /**
         * How many levels deep the generated component inheritance chain should be.
         * Requires `componentExtends`. A depth of 4 generates `__bsbench_<suite>_d1` through `_d4`, each extending the
         * one before, and the suite runs inside `_d4`.
         */
        depth?: number;
        /**
         * The name of the leaf component generated for this suite (set during beforeBuildProgram).
         */
        generatedComponentName?: string;
        /** explicit stable key, overriding the one derived from the name */
        key?: string;
        /** former keys or names of this suite */
        aliases?: string[];
        /** display title, e.g. "Add vs. increment". Defaults to the namespace name */
        title?: string;
        /** one or two sentences on what the suite compares and why it matters */
        description?: string;
        /** the category's display name, e.g. "Strings". Suites that give the same name are grouped together */
        category?: string;
        /** the task this suite answers, short: "Check if a value is a number" (the site supplies "the fastest way to…") */
        question?: string;
    };
    file: BrsFile;
}

export default () => {
    return new BsBenchPlugin();
}
