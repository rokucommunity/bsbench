import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { Program, standardizePath as s } from 'brighterscript';
import pluginFactory from './Plugin';
import { Catalog, readCatalog } from './results/schema';

const tempDir = s`${__dirname}/../../.tmp/plugin-spec`;

describe('Plugin', () => {
    let program: Program;
    const catalogPath = s`${tempDir}/catalog.json`;

    beforeEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
        program = new Program({
            rootDir: s`${tempDir}/rootDir`,
            stagingDir: s`${tempDir}/stagingDir`,
            cwd: tempDir,
            bsbenchOptions: { runId: 'run-123', catalogPath: catalogPath }
        } as any);
        program.plugins.add(pluginFactory());
        program.setFile('source/bsbench.bs', `
            namespace bsbench
                const allSuites = []
                const usesMicroseconds = false
                const runId = ""
                function getAll()
                    print runId
                    return allSuites
                end function
            end namespace
        `);
    });

    afterEach(() => {
        program.dispose();
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    function diagnostics() {
        return program.getDiagnostics().map(x => x.message);
    }

    async function build() {
        await program.validate();
        await program.build();
        return {
            catalog: JSON.parse(fs.readFileSync(catalogPath).toString()) as Catalog,
            brs: fs.readFileSync(s`${tempDir}/stagingDir/source/bsbench.brs`).toString()
        };
    }

    it('writes a catalog that reads back unchanged', async () => {
        program.setFile('source/benchmarks/Round.bs', `
            @suite({ title: "Round trip", category: "Numbers & operators", description: "d", variants: { size: [1, 2] } })
            namespace Round
                sub setup()
                    value = variant.size
                end sub
                @test({ name: "add", common: true })
                sub _()
                    x = helper(value)
                end sub
                function helper(v)
                    return v + 1
                end function
            end namespace
        `);
        const { catalog } = await build();
        expect(readCatalog(JSON.parse(JSON.stringify(catalog)))).to.eql(catalog);
        expect(catalog.suites[0]).to.include({ category: 'Numbers & operators', title: 'Round trip' });
    });

    it('derives stable keys from names and supports explicit keys and aliases', async () => {
        program.setFile('source/benchmarks/Alpha.bs', `
            @suite({ aliases: ["OldAlpha"], description: "alpha things" })
            namespace AlphaSuite
                sub setup()
                    value = 1
                end sub

                @test("Add One")
                sub _()
                    value = value + 1
                end sub

                @test({ name: """"" = """"", key: "empty-eq-empty", aliases: ["old-empty"] })
                sub _()
                    result = "" = ""
                end sub
            end namespace
        `);
        const { catalog, brs } = await build();
        expect(diagnostics()).to.eql([]);
        const suite = catalog.suites[0];
        expect(suite.key).to.equal('alpha-suite');
        expect(suite.aliases).to.eql(['old-alpha']);
        expect(suite.description).to.equal('alpha things');
        expect(suite.setupCode).to.equal('value = 1');
        expect(suite.tests.map(t => [t.key, t.name, t.aliases])).to.eql([
            ['add-one', 'Add One', []],
            ['empty-eq-empty', '"" = ""', ['old-empty']]
        ]);
        expect(suite.tests[0].code).to.equal('value = value + 1');
        expect(suite.tests[0].codeHash).to.match(/^[0-9a-f]{12}$/);
        expect(catalog.hash).to.match(/^[0-9a-f]{16}$/);

        //keys and runId are available on-device
        expect(brs).to.include('key: "alpha-suite"');
        expect(brs).to.include('key: "add-one"');
        expect(brs).to.include('print "run-123"');
    });

    it('generates variant keys', async () => {
        program.setFile('source/benchmarks/Beta.bs', `
            @suite({ variants: { value: [1, "a"], count: [10] } })
            namespace Beta
                @test("t")
                sub _()
                    x = variant.value
                end sub
            end namespace
        `);
        const { catalog, brs } = await build();
        expect(catalog.suites[0].variants.map(v => v.key)).to.eql([`value=1,count=10`, `value='a',count=10`]);
        expect(brs).to.include(`__key: "value='a',count=10"`);
    });

    it('changes codeHash only when timed code changes, not formatting', async () => {
        const make = (body: string) => `
            @suite()
            namespace Gamma
                @test("t")
                sub _()
                    ${body}
                end sub
            end namespace
        `;
        program.setFile('source/benchmarks/Gamma.bs', make('x = 1'));
        const first = (await build()).catalog.suites[0].tests[0].codeHash;

        program.setFile('source/benchmarks/Gamma.bs', make('\n\n            x = 1   '));
        const reformatted = (await build()).catalog.suites[0].tests[0].codeHash;

        program.setFile('source/benchmarks/Gamma.bs', make('x = 2'));
        const changed = (await build()).catalog.suites[0].tests[0].codeHash;

        expect(reformatted).to.equal(first);
        expect(changed).not.to.equal(first);
    });

    it('includes the functions a test calls in its codeHash', async () => {
        const make = (helperBody: string) => `
            @suite()
            namespace Delta
                @test("t")
                sub _()
                    x = helper()
                end sub
                function helper()
                    ${helperBody}
                end function
            end namespace
        `;
        program.setFile('source/benchmarks/Delta.bs', make('return 1'));
        const first = (await build()).catalog.suites[0];

        program.setFile('source/benchmarks/Delta.bs', make('return 2'));
        const changed = (await build()).catalog.suites[0];

        expect(first.helperCode).to.include('function helper()');
        expect(first.helperCode).not.to.include('x = helper()');
        expect(changed.tests[0].codeHash).not.to.equal(first.tests[0].codeHash);
    });

    it('reads title, category and the article comment above @suite', async () => {
        program.setFile('source/benchmarks/Meta.bs', [
            `'bs:disable-next-line`,
            `' Some **intro**.`,
            `'`,
            `' A second paragraph with \`code\`.`,
            `@suite({ title: "Fancy ""title""", category: "strings", description: "Does a thing" })`,
            `namespace Meta`,
            `    @test("t")`,
            `    sub _()`,
            `    end sub`,
            `end namespace`
        ].join('\n'));
        const { catalog } = await build();
        expect(diagnostics()).to.eql([]);
        expect(catalog.suites[0]).to.include({
            title: 'Fancy "title"',
            category: 'strings',
            description: 'Does a thing',
            //(stops at bs: directive comments)
            article: 'Some **intro**.\n\nA second paragraph with `code`.'
        });
    });

    it('names case/approach tests "<case>: <approach>" so their keys match untagged names', async () => {
        program.setFile('source/benchmarks/Cases.bs', [
            `@suite()`,
            `namespace Cases`,
            `    @test({ case: "2 elements", approach: "push" })`,
            `    sub _()`,
            `    end sub`,
            `    @test({ case: "2 elements", approach: "append literal" })`,
            `    sub _()`,
            `    end sub`,
            `end namespace`
        ].join('\n'));
        const { catalog } = await build();
        expect(diagnostics()).to.eql([]);
        expect(catalog.suites[0].tests.map(t => [t.key, t.name, t.case, t.approach])).to.eql([
            ['2-elements-push', '2 elements: push', '2 elements', 'push'],
            ['2-elements-append-literal', '2 elements: append literal', '2 elements', 'append literal']
        ]);
    });

    it('warns when only some tests are tagged with case/approach, or a case has one approach', async () => {
        program.setFile('source/benchmarks/Partial.bs', `
            @suite()
            namespace Partial
                @test({ case: "a", approach: "x" })
                sub _()
                end sub
                @test("untagged")
                sub _()
                end sub
            end namespace
        `);
        await program.validate();
        const text = diagnostics().join('\n');
        expect(text).to.include('needs both too');
        expect(text).to.include('has only one approach');
    });

    it('flags duplicate test keys', async () => {
        program.setFile('source/benchmarks/Dup.bs', `
            @suite()
            namespace Dup
                @test("push and join")
                sub _()
                end sub
                @test("Push And Join")
                sub _()
                end sub
            end namespace
        `);
        await program.validate();
        expect(diagnostics().join('\n')).to.include('has key "push-and-join", which is already used');
    });
});
